# 服务容器

- [简介](#introduction)
- [注册服务](#registering-services)
    - [在 `src/app.rs` 中注册服务](#registering-services-in-app)
    - [每次解析时构建新实例](#building-a-fresh-service-each-time)
    - [依赖其他服务](#depending-on-other-services)
    - [Trait 契约](#trait-contracts)
    - [替换已有服务](#replacing-a-service)
    - [使用属性宏注册服务](#service-functions)
- [使用服务](#using-services)
    - [在处理器中](#in-handlers)
    - [在其他任意位置](#anywhere-else)
    - [在应用引导时构建](#when-the-application-boots)
- [单例与共享状态](#services-are-shared)

<a name="introduction"></a>
## 简介

大多数应用都有一些只需构建一次即可全局复用的对象：支付服务商的客户端、熟知税率规则的计算器，或者从数据库加载的配置缓存。在每个处理器里重复构建既浪费资源，把它们层层传参给每个函数又十分繁琐。服务容器（Service Container）正是用来管理这类对象的。你只需注册一次服务，Laravel 会在它首次被需要时构建实例，之后所有按类型请求该服务的处理器都会拿到同一个实例。

许多 Rust 框架习惯把共享值放进一个单一的应用状态结构体中（例如 Axum 的 `State`），让每个处理器接收完整状态。Laravel 则选择将每个服务独立注册。处理器只需按需声明自己用到的服务（如 `Inject<Stripe>`），而没有任何地方请求的服务则永远不会被构建。

接收 `Inject<Stripe>` 的处理器无需关心 API 密钥来自哪里、客户端如何构造。而在测试中，你无需改动处理器代码，就能直接将该服务[替换为 Fake 模拟实现](testing.md#swapping-services)。

Laravel 会自动注册数据库、缓存、邮件发送器等自身服务，你可以通过 `laravel::mail::to(..)` 等辅助函数直接使用它们。服务容器主要用来管理你为应用新增的自定义服务。

请把服务容器留给持有配置、外部客户端、共享状态，或需要在测试中替换的 [trait 契约](#trait-contracts)的类型。无状态的业务逻辑（例如下单或生成导出文件）无需创建一个空结构体并注册为单例，直接在 `src/orders.rs` 等模块中编写普通的 `pub async fn` 函数，并在其中直接调用模型、`laravel::mail::to(..)` 等辅助函数或 [`laravel::resolve`](#anywhere-else) 即可。

<a name="registering-services"></a>
## 注册服务

假设你的应用通过 Stripe 扣款。客户端需要读取 Stripe 密钥，而该密钥由一个[配置段](configuration.md#your-own-config-sections)从环境变量中读取。下面的文件定义了该客户端及其配置段：

```rust
// src/services/stripe.rs
use laravel::config::Section;
use laravel::http::client;

#[derive(Clone, Section)]
pub struct StripeConfig {
    #[env("STRIPE_KEY", required)]
    pub key: String,
}

pub struct Stripe {
    key: String,
}

impl Stripe {
    pub fn new(key: &str) -> Self {
        Self { key: key.to_owned() }
    }

    pub async fn charge(&self, cents: u64) -> laravel::Result<()> {
        client::post("https://api.stripe.com/v1/payment_intents")
            .token(&self.key)
            .form([("amount", cents.to_string()), ("currency", "usd".to_owned())])
            .await?;

        Ok(())
    }
}
```

<a name="registering-services-in-app"></a>
### 在 `src/app.rs` 中注册服务

在 `src/app.rs` 中通过 `with_services` 注册服务。`singleton` 会注册一个异步工厂函数，它将在首次有人请求该服务时执行：

```rust
// src/app.rs
use laravel::Application;
use laravel::foundation::ApplicationBuilder;

use crate::services::stripe::{Stripe, StripeConfig};

pub fn configure() -> ApplicationBuilder {
    Application::configure().with_services(|app| {
        app.singleton(async |app| {
            let key = &app.config().section::<StripeConfig>().key;

            Ok(Stripe::new(key))
        });
    })
}
```

现在任何处理器都可以接收 `Inject<Stripe>` 参数了。工厂函数会收到容器引用，因此可以通过 `app.config()` 读取配置。它返回 `laravel::Result`，所以内部可以使用 `?`。如果构建失败，请求方会收到该错误，而下一个请求到来时会再次尝试构建。

如果某个服务不需要读取配置也不依赖其他服务，你可以直接构建好实例并用 `instance` 注册。例如，下面的 `Pricing` 计算器只需要一个税率：

```rust
// src/app.rs
use crate::services::pricing::Pricing;

app.instance(Pricing::new(0.07));
```

处理器同样通过 `Inject<Pricing>` 接收它，用法与工厂构建的服务完全一致。如果希望每次请求该服务时都重新构建一个新实例，请使用 `bind`，详见[每次解析时构建新实例](#building-a-fresh-service-each-time)。

> [!NOTE]
> 请直接注册服务类型本身（如 `Stripe`），而不是 `Arc<Stripe>`。容器内部已经共享了唯一实例，`Inject<Stripe>` 也是按 `Stripe` 类型来查找的。只有在服务结构体内部持有[依赖的其他服务](#depending-on-other-services)时，才需要在字段中使用 `Arc<T>`。

<a name="building-a-fresh-service-each-time"></a>
### 每次解析时构建新实例

`singleton` 只会构建一个实例并在所有请求间共享，适合支付客户端等对所有请求行为一致的服务。当服务需要依赖当前请求的上下文数据（例如当前租户或已登录用户）时，请改用 `bind` 注册。它的工厂函数会在每次请求该服务时于当前请求的上下文中运行，从而可以读取该请求的[上下文值](context.md#adding-to-the-context)。下面的 `TenantReports` 服务就是按当前请求所属的租户来构建的：

```rust
// src/app.rs
use laravel::context;

use crate::services::reports::TenantReports;

app.bind(async |_app| {
    let tenant: Option<String> = context::get("tenant");

    Ok(TenantReports::new(tenant))
});
```

对于 [trait 契约](#trait-contracts)，请使用 `bind_as`。如果想把每次新建的服务直接注册在定义它的代码旁边，而不是写在 `src/app.rs` 中，可以使用 [`#[bind]` 属性宏](#service-functions)。

<a name="depending-on-other-services"></a>
### 依赖其他服务

服务之间常常相互依赖。例如，结账服务（`Checkout`）需要依赖 `Stripe` 来完成收款。请在字段中用 `Arc<T>` 保存所依赖的服务：

```rust
// src/services/checkout.rs
use std::sync::Arc;

use crate::services::stripe::Stripe;

pub struct Checkout {
    stripe: Arc<Stripe>,
}

impl Checkout {
    pub fn new(stripe: Arc<Stripe>) -> Self {
        Self { stripe }
    }

    pub async fn pay(&self, cents: u64) -> laravel::Result<()> {
        self.stripe.charge(cents).await
    }
}
```

在工厂函数中，通过容器解析出所依赖的服务。`resolve` 会返回包装好的 `Arc<T>`，可直接存入结构体字段：

```rust
// src/app.rs
app.singleton(async |app| {
    let stripe = app.resolve::<Stripe>().await?;

    Ok(Checkout::new(stripe))
});
```

`Checkout` 持有的 `Stripe` 与所有接收 `Inject<Stripe>` 的处理器是同一个共享实例。

<a name="trait-contracts"></a>
### Trait 契约

有时你希望业务代码面向抽象接口使用服务，而不绑定具体实现。例如你的应用需要通过地理编码器查询地址坐标，目前使用 Mapbox，但日后可能会迁移到 Google Maps。只要按 trait 契约注册地理编码器，处理器就可以只请求 `Inject<dyn Geocoder>`。将来切换到 Google Maps 时，只需修改一处注册代码，所有处理器都无需改动。

由于 Rust 无法直接通过 `dyn Trait` 调用 `async fn` 方法，请在 `Cargo.toml` 中添加 `async-trait` crate，并在 trait 及其每个实现上标注 `#[async_trait]`：

```toml
[dependencies]
async-trait = "0.1"
```

定义契约：

```rust
// src/services/geocoder.rs
use async_trait::async_trait;

pub struct Coordinates {
    pub latitude: f64,
    pub longitude: f64,
}

#[async_trait]
pub trait Geocoder: Send + Sync {
    async fn locate(&self, address: &str) -> laravel::Result<Coordinates>;
}
```

然后为 Mapbox 实现该 trait：

```rust
// src/services/mapbox.rs
use async_trait::async_trait;
use laravel::config::Section;

use crate::services::geocoder::{Coordinates, Geocoder};

#[derive(Clone, Section)]
pub struct MapboxConfig {
    #[env("MAPBOX_TOKEN", required)]
    pub token: String,
}

pub struct Mapbox {
    token: String,
}

impl Mapbox {
    pub fn new(token: &str) -> Self {
        Self { token: token.to_owned() }
    }
}

#[async_trait]
impl Geocoder for Mapbox {
    async fn locate(&self, address: &str) -> laravel::Result<Coordinates> {
        // 调用 Mapbox API 获取地址坐标...
    }
}
```

使用 `singleton_as` 注册它，其工厂函数返回 `Arc<dyn Geocoder>`：

```rust
// src/app.rs
use std::sync::Arc;

use crate::services::geocoder::Geocoder;
use crate::services::mapbox::{Mapbox, MapboxConfig};

app.singleton_as(async |app| {
    let token = &app.config().section::<MapboxConfig>().token;

    Ok(Arc::new(Mapbox::new(token)) as Arc<dyn Geocoder>)
});
```

现在处理器可以请求该契约，而无需直接依赖 Mapbox 了。下面这个处理器在查询地址时完全不关心底层使用的是哪家服务：

```rust
use laravel::prelude::*;

use crate::services::geocoder::Geocoder;

pub async fn show(geocoder: Inject<dyn Geocoder>) -> laravel::Result<String> {
    let place = geocoder.locate("1600 Pennsylvania Ave NW, Washington, DC").await?;

    Ok(format!("{}, {}", place.latitude, place.longitude))
}
```

要切换到 Google Maps 时，只需为 `GoogleMaps` 实现 `Geocoder` 并修改注册代码即可，处理器保持原样。如果你同时还需要直接注册 `Mapbox` 本身，请分别注册契约和具体类型：容器不会自动把结构体实现的 trait 绑定上去。对于已经手动构建好的实例，请使用 `instance_as`。

契约也让测试变得更简单。在测试中，你可以换入一个返回固定坐标的模拟地理编码器，这样测试永远不会真正请求 Mapbox，Mapbox 自身也无需夹杂任何仅用于测试的代码。测试指南的[替换服务](testing.md#swapping-services)一节介绍了如何使用 `swap_as` 实现这一点。

<a name="replacing-a-service"></a>
### 替换已有服务

再次注册同一类型会覆盖之前的注册。由于你的应用服务总是在所有扩展包之后注册，你可以直接用自己的实现替换扩展包提供的服务（例如计费扩展包中的 `Stripe` 客户端）：

```rust
// src/app.rs
Application::configure().with_services(|app| {
    app.instance(Stripe::new("sk_test_..."));
})
```

<a name="service-functions"></a>
### 使用属性宏注册服务

每在 `src/app.rs` 中注册一个服务，该文件就会多出一个工厂函数，久而久之会变得冗长。`#[singleton]` 和 `#[bind]` 属性宏允许你将服务直接注册在它的实现代码旁边。只需用 `#[singleton]` 标记一个异步函数，它就会成为其返回值类型的工厂函数。该函数的参数写法与处理器一致：配置段使用 `Section<T>`，其他服务使用 `Inject<T>`。

下面这个函数在 `src/services/stripe.rs` 中注册了同样的 `Stripe` 服务：

```rust
// src/services/stripe.rs
use laravel::container::singleton;

#[singleton]
async fn stripe(config: Section<StripeConfig>) -> laravel::Result<Stripe> {
    Ok(Stripe::new(&config.key))
}
```

如果希望[每次请求时都构建新实例](#building-a-fresh-service-each-time)，请改用 `#[bind]`：

```rust
// src/services/reports.rs
use laravel::container::bind;

#[bind]
async fn tenant_reports() -> laravel::Result<TenantReports> {
    Ok(TenantReports::new(laravel::context::get("tenant")))
}
```

Laravel 会自动发现这些服务，无需在 `src/app.rs` 中注册。它们可以位于任意模块中，只要该模块已在模块树中声明即可（例如在 `src/lib.rs` 中写上 `pub mod services;`）。Rust 只会编译显式声明的模块，未声明文件中的服务不会被 Laravel 发现。

若要同时将服务注册为某个 [trait 契约](#trait-contracts)，请通过 `as` 参数指定契约类型。下面的函数注册了前文提到的 Mapbox 地理编码器，取代了 `src/app.rs` 中的 `singleton_as` 调用：

```rust
// src/services/mapbox.rs
use laravel::container::singleton;

#[singleton(as = dyn Geocoder)]
async fn mapbox(config: Section<MapboxConfig>) -> laravel::Result<Mapbox> {
    Ok(Mapbox::new(&config.token))
}
```

此后，接收 `Inject<dyn Geocoder>` 的处理器与接收 `Inject<Mapbox>` 的处理器将共享同一个实例。

<a name="using-services"></a>
## 使用服务

<a name="in-handlers"></a>
### 在处理器中

处理器通过 `Inject<T>` 参数接收服务，该类型实现了自动解引用（Deref），可直接访问服务方法：

```rust
use laravel::prelude::*;

use crate::services::stripe::Stripe;

pub async fn store(stripe: Inject<Stripe>) -> laravel::Result<Redirect> {
    stripe.charge(2_000).await?;

    Ok(Redirect::back())
}
```

[中间件函数](middleware.md#middleware-arguments)、[队列任务](queues.md)、[事件监听器](events.md)和[控制台命令](console.md)同样以 `Inject<T>` 参数的方式注入服务。

<a name="anywhere-else"></a>
### 在其他任意位置

在没有处理器参数的上下文中（例如定时任务或传给 [`once`](context.md#memoizing-with-once) 的闭包中），可以调用 `laravel::resolve`。解析过程可能会异步构建服务，因此需要 `.await`：

```rust
use crate::services::stripe::Stripe;

pub async fn charge_monthly_fee() -> laravel::Result<()> {
    let stripe = laravel::resolve::<Stripe>().await?;

    stripe.charge(1_000).await
}
```

`laravel::resolve` 在应用运行的任何位置都可用：请求、命令、队列任务、引导钩子以及测试中均可调用。

<a name="when-the-application-boots"></a>
### 在应用引导时构建

默认情况下，Laravel 会在某个服务首次被使用时才构建它，而不是在应用启动引导时。如果工厂函数失败（例如外部服务宕机），那么第一个需要该服务的请求就会报错。如果你希望在应用引导时就提前构建好某个服务，请在 `src/app.rs` 的 `booted` 回调中解析它。该回调会在所有扩展包的服务提供者引导完成后执行一次，若返回错误则会阻止应用继续启动：

```rust
// src/app.rs
use laravel::Application;

use crate::services::stripe::Stripe;

Application::configure().booted(async |app| {
    app.resolve::<Stripe>().await?;

    Ok(())
})
```

<a name="services-are-shared"></a>
## 单例与共享状态

单例服务在应用整个运行期间为所有请求提供服务，`Inject<T>` 向每个请求提供它的共享引用（类似 `Arc`）。因此，服务结构体的字段只应保存所有请求共用的数据，绝不要存放属于单个请求的状态。当前用户等与单次请求相关的值应当作为参数传递给服务方法：

```rust
// src/services/checkout.rs
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::models::User;
use crate::services::stripe::Stripe;

pub struct Checkout {
    stripe: Arc<Stripe>,
    orders: AtomicU64,
}

impl Checkout {
    pub fn new(stripe: Arc<Stripe>) -> Self {
        Self { stripe, orders: AtomicU64::new(0) }
    }

    pub async fn pay(&self, user: &User, cents: u64) -> laravel::Result<()> {
        self.stripe.charge(cents).await?;
        self.orders.fetch_add(1, Ordering::Relaxed);

        tracing::info!(user.id = user.id, cents, "Checkout complete");

        Ok(())
    }
}
```

处理器将当前登录用户传入方法，这样即使两位顾客在同一时刻结账，也不会互相干扰或看到彼此的数据：

```rust
use laravel::prelude::*;

use crate::models::User;
use crate::services::checkout::Checkout;

pub async fn store(
    user: Authenticated<User>,
    checkout: Inject<Checkout>,
) -> laravel::Result<Redirect> {
    checkout.pay(&user, 2_000).await?;

    Ok(Redirect::back())
}
```

`orders` 统计了服务自启动以来跨所有请求处理的订单总数。由于 `pay` 只持有 `&self`，这里使用了 `AtomicU64`，从而可以通过共享引用安全地更新计数。对于服务运行期间需要修改的其他状态数据，请像处理普通多线程共享数据一样使用 `Mutex`。

> [!NOTE]
> 如果处理器跨越 `.await` 持有了标准库的 `Mutex` 锁，代码将无法通过编译，且报错会指向路由注册处：“this function can't handle requests”。此时可以在处理器上添加 [`#[laravel::routing::debug_handler]`](handlers.md#when-a-function-cant-handle-requests)，编译器就会明确指出是哪把锁导致的问题。请确保在 `.await` 之前释放锁，或者在确实需要跨 `.await` 持有锁时改用 `tokio::sync::Mutex`。
