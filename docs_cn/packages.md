# 扩展包开发

- [简介](#introduction)
- [创建扩展包](#creating-a-package)
- [服务提供者](#service-providers)
    - [服务提供者可以注册的内容](#what-a-provider-can-add)
- [安装扩展包](#installing-a-package)
    - [添加 crate 依赖](#adding-the-crate)
    - [启用扩展包 Features](#enabling-package-features)
    - [注册服务提供者](#registering-the-provider)
- [配置](#configuration)
- [服务](#services)
- [路由](#routes)
- [中间件](#middleware)
- [视图](#views)
- [前端资源](#assets)
    - [使用 Vite 构建资源](#building-assets-with-vite)
- [数据库迁移](#migrations)
- [命令与定时任务](#commands)
- [错误处理](#errors)
- [日志](#logging)
- [启动时检查](#checks-at-boot)
- [测试扩展包](#testing-packages)

<a name="introduction"></a>
## 简介

扩展包（Packages）是为 Laravel 扩展可复用功能的主要方式——小到第三方支付客户端，大到自带路由、视图和数据库表的完整管理后台。

像 `reqwest` 和 `chrono` 这类通用 Rust crate，只需添加到 `Cargo.toml` 即可在任何应用中使用。而 Laravel 扩展包更进一步：它们是依赖 `laravel-rust` 的标准 Rust 库 crate，通过[服务提供者（Service Provider）](#service-providers)无缝集成到应用中，为应用添加配置、服务、路由、视图、静态资源以及数据库迁移。

为了演示各个部分是如何协作的，我们将以构建一个 `example-package` 扩展包为例，它能够提供励志名言，并拥有自己的配置、服务、路由、中间件、视图和样式表。

<a name="creating-a-package"></a>
## 创建扩展包

使用 `cargo new --lib` 创建一个库 crate，然后添加禁用了默认 features 的 `laravel-rust`：

```shell
cargo add laravel-rust --no-default-features
```

由于 Cargo 会在整个依赖图中合并启用的 features，如果在扩展包中保留默认 features，就会强迫所有安装该扩展包的应用一并引入 Inertia 和 MiniJinja。请仅在扩展包实际使用 `laravel::inertia` 时启用 `inertia`，直接调用 MiniJinja 引擎时启用 `minijinja`，以及包含[数据库迁移](#migrations)时启用 `database`：

```toml
# Cargo.toml
[dependencies]
laravel-rust = { version = "0.1", default-features = false, features = ["database"] }
```

<a name="service-providers"></a>
## 服务提供者

服务提供者是一个实现了 `ServiceProvider` trait 的结构体，它是扩展包向应用注册所有内容的统一入口：

```rust
use laravel::config::{Config, Env};
use laravel::container::{Container, Registrar};
use laravel::foundation::ServiceProvider;

pub struct InspireServiceProvider;

impl ServiceProvider for InspireServiceProvider {
    fn config(&self, config: &mut Config, env: &Env) {
        // 注册扩展包的默认配置...
    }

    fn register(&self, app: &mut Registrar) {
        // 注册服务、路由、视图、命令等...
    }

    async fn boot(&self, app: &Container) -> laravel::Result<()> {
        // 校验配置或执行启动检查...

        Ok(())
    }
}
```

这三个方法都是可选的。Laravel 会按以下顺序调用它们：

1. **`config`**：在每个服务提供者上运行，用于注册默认[配置](#configuration)。应用的配置会在之后运行，从而允许应用覆盖扩展包的默认值。
2. **`register`**：在每个服务提供者上运行，用于绑定服务、路由、视图、命令和其他钩子。此时配置已最终确定，因此你可以读取 `app.config()` 来决定要注册哪些内容。
3. **`boot`**：在应用启动期间、开始服务请求或执行命令之前运行一次。适合用于解析服务并执行[启动检查](#checks-at-boot)。

`register` 中不能直接解析服务，因为服务是在首次使用时才延迟构建的。当一个服务依赖另一个服务时，请在服务的工厂函数内部解析其依赖。

<a name="what-a-provider-can-add"></a>
### 服务提供者可以注册的内容

在 `register` 中，`Registrar` 暴露了一系列构建器，它们分别对应应用 `src/app.rs` 中的回调：

| 构建器 | 注册内容 | `src/app.rs` 中的对应方法 |
| --- | --- | --- |
| `routing()` | [路由](#routes)与内嵌[静态资源](#assets) | `with_routing` |
| `middleware()` | 全局、`web` 和 `api` [中间件](#middleware) | `with_middleware` |
| `views()` | [视图](#views)命名空间、引擎和共享数据 | `with_views` |
| `events()` | [事件监听器](events.md) | `with_events` |
| `commands()` | [控制台命令](#commands) | `with_commands` |
| `schedule()` | [定时任务](#commands) | `with_schedule` |
| `ticks()` | 在服务器和队列处理器中重复执行的 [周期任务（Ticks）](tasks.md#ticks) | `with_ticks` |
| `errors()` | 自定义[错误](#errors)状态码和渲染器 | `with_errors` |
| `logging()` | 自定义 [`tracing` layers](#logging) | `with_logging` |
| `head()` | 默认 [`<head>` 标签](head.md) | `with_head` |
| `migrations()` | 扩展包[数据库迁移](#migrations) | `with_migrations` |
| `sessions()`、`cache()`、`mail()`、`queue()`、`features()` | 自定义驱动，如 [Session 存储](session.md#session-stores-of-your-own)或[缓存驱动](cache.md#custom-drivers) | `with_services` |

扩展包不能注册[认证看守器（Guards）](authentication.md#registering-a-guard)；只有应用自身才能通过 `with_auth` 注册看守器。

<a name="installing-a-package"></a>
## 安装扩展包

在应用中安装一个 Laravel 扩展包需要两个明确的步骤：将 crate 添加到 `Cargo.toml`，以及在 `src/app.rs` 中注册它的服务提供者。显式注册服务提供者能够保持应用启动流程的透明性，让你在一处就能看清应用加载了哪些扩展包。

<a name="adding-the-crate"></a>
### 添加 crate 依赖

在应用根目录下，使用 `cargo add` 添加扩展包：

```shell
cargo add example-package
```

Cargo 会解析最新的兼容版本，并将其添加到 `Cargo.toml` 的 `[dependencies]` 下：

```toml
[dependencies]
example-package = "0.1.0"
```

如果在本地同时开发扩展包与应用，可以使用 `cargo add --path ../example-package` 让 Cargo 直接指向本地目录。

<a name="enabling-package-features"></a>
### 启用扩展包 Features

为了保持较快的编译速度和较小的二进制体积，扩展包通常会将可选功能（例如将名言导出为 PDF 的 `pdf` feature）放在 Cargo features 后面，让应用只编译实际用到的部分。你可以在添加扩展包时一并启用所需 features：

```shell
cargo add example-package --features pdf
```

或者直接在 `Cargo.toml` 中启用它们：

```toml
[dependencies]
example-package = { version = "0.1.0", features = ["pdf"] }
```

你无需手动启用扩展包所依赖的 `laravel-rust` features；Cargo 会在编译时自动将扩展包所需的 features 与你的应用合并。

<a name="registering-the-provider"></a>
### 注册服务提供者

将 crate 添加到 `Cargo.toml` 后即可导入其类型，但此时它还没有接入你的应用。要激活扩展包的默认配置、服务、路由、视图、中间件和迁移，请在 `src/app.rs` 中通过 `with_providers` 注册其服务提供者：

```rust
use laravel::Application;

Application::configure()
    .with_providers(|providers| {
        providers.add(example_package::InspireServiceProvider);
    })
```

服务提供者按添加顺序依次执行，因此如果两个提供者绑定了相同的服务或配置，后添加的会覆盖先添加的。无论 `with_providers` 出现在 `Application::configure()` 链式调用的哪个位置，应用自身的回调（`with_config`、`with_services`、`with_routing`、`with_middleware` 等）始终在所有服务提供者之后运行，确保应用随时可以自定义或替换任何扩展包的默认行为。

<a name="configuration"></a>
## 配置

大多数扩展包都需要暴露可配置项，例如 API 密钥、功能开关或默认行为。在扩展包内部，可以通过派生 `Section` 定义一个公开的[配置段](configuration.md#your-own-config-sections)结构体，并在字段上标注 `#[env(..)]` 属性，以便应用通过环境变量进行配置：

```rust
use laravel::config::Section;

#[derive(Debug, Clone, Section)]
pub struct InspireConfig {
    #[env("INSPIRE_HEADER", default = true)]
    pub header: bool,
    #[env("INSPIRE_QUOTES", separator = "|")]
    pub quotes: Vec<String>,
}
```

Laravel 会自动发现应用自身 `app` crate 中的 `#[derive(Section)]` 结构体，而扩展包则需要在服务提供者的 `config` 方法中显式启用发现。在 `ServiceProvider::config` 中调用 `config.discover(env!("CARGO_CRATE_NAME"), env)`，即可从环境变量加载扩展包 crate 中的所有配置段：

```rust
use laravel::config::{Config, Env};
use laravel::foundation::ServiceProvider;

impl ServiceProvider for InspireServiceProvider {
    fn config(&self, config: &mut Config, env: &Env) {
        config.discover(env!("CARGO_CRATE_NAME"), env);
    }
}
```

如果你需要在 Rust 代码中手动构造配置段而不是派生 `Section`，可以在扩展包提供者的 `config` 方法中改用 `config.set(..)` 直接注册。

由于所有扩展包提供者的 `config` 方法都在应用自身的 `with_config` 回调之前运行，安装你扩展包的应用可以在 `src/app.rs` 中覆盖单个字段，同时保留扩展包的其他默认设置。请为配置段结构体派生 `Clone`，以便使用方能够通过 `section_mut` 修改它：

```rust
// src/app.rs（位于使用该扩展包的应用中）
use example_package::InspireConfig;
use laravel::Application;

Application::configure()
    .with_config(|config, _| {
        config.section_mut::<InspireConfig>().header = false;
    })
```

<a name="services"></a>
## 服务

在 `register` 中注册扩展包的[服务](container.md)。例如，下面注册了一个由 `InspireConfig` 初始化的 `Quotes` 单例：

```rust
use laravel::container::Registrar;

#[derive(Clone)]
pub struct Quotes {
    quotes: Vec<String>,
}

impl Quotes {
    pub fn new(quotes: Vec<String>) -> Self {
        Self { quotes }
    }

    pub fn all(&self) -> &[String] {
        &self.quotes
    }
}

fn register(&self, app: &mut Registrar) {
    app.singleton(async |app| {
        let config = app.config().section::<InspireConfig>();

        Ok(Quotes::new(config.quotes.clone()))
    });
}
```

由于单例工厂在首次解析时才延迟运行，它们总能读取到应用最终生效的配置。

你也可以使用 [`#[singleton]` 或 `#[bind]`](container.md#service-functions) 定义服务，并调用 `app.discover` 一次性注册 crate 中所有基于属性宏的服务、命令函数、监听器和定时任务：

```rust
use laravel::config::Section;
use laravel::container::singleton;

#[singleton]
async fn quotes(config: Section<InspireConfig>) -> laravel::Result<Quotes> {
    Ok(Quotes::new(config.quotes.clone()))
}

fn register(&self, app: &mut Registrar) {
    app.discover(env!("CARGO_CRATE_NAME"));
}
```

应用随后即可通过 `Inject<Quotes>` 注入你的服务，或在 `with_services` 中替换它。

<a name="routes"></a>
## 路由

通过 `app.routing()` 在 `web` 或 `api` 路由组中注册路由：

```rust
use laravel::container::{Inject, Registrar};

fn register(&self, app: &mut Registrar) {
    app.routing().web(|route| {
        route.get("/inspire", inspire);
    });
}

/// `GET /inspire`: 每行输出一条名言。
pub async fn inspire(quotes: Inject<Quotes>) -> String {
    quotes.all().join("\n")
}
```

请将路由处理器声明为 `pub`。由于[路由是由其处理器标识的](routing.md#routes-are-identified-by-their-handlers)，应用可以通过处理器路径来生成指向扩展包路由的链接，例如 `route!(example_package::inspire)?`。

<a name="middleware"></a>
## 中间件

扩展包可以在其服务提供者的 `register` 方法中通过 `app.middleware()` 添加全局、`web` 或 `api` [中间件](middleware.md)。由于在 `register` 执行时，所有提供者的 `config` 方法以及应用的 `with_config` 回调都已经运行完毕，你可以直接读取最终的 `InspireConfig`，仅在 `header` 启用时挂载 `AddInspiration`：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

impl ServiceProvider for InspireServiceProvider {
    fn register(&self, app: &mut Registrar) {
        if app.config().section::<InspireConfig>().header {
            app.middleware().web(|web| {
                web.append(AddInspiration);
            });
        }
    }
}
```

由于使用方应用的 `with_middleware` 回调在所有提供者之后运行，应用也可以在 `src/app.rs` 中通过 `web.remove::<AddInspiration>()` 移除扩展包添加的中间件。

<a name="views"></a>
## 视图

由于部署后的 Laravel 应用是一个不包含扩展包源码目录的单一二进制文件，请使用 `laravel::embed!`（相对于扩展包的 `Cargo.toml` 解析路径）内嵌扩展包模板，并将它们注册到指定命名空间下：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.views().namespace("inspire", laravel::embed!("resources/views"));
}
```

使用 `view("inspire::quote", data! { quote })` 即可渲染带命名空间的视图。应用可以在 `resources/views/vendor/inspire/quote.html` 放置同名文件来覆盖扩展包的任意视图。

扩展包在生产环境中无需启用 `minijinja` feature 来渲染 `.html` 视图，因为宿主应用会提供模板引擎。只需在 `dev-dependencies` 中启用它以运行扩展包自身的测试即可：

```shell
cargo add --dev laravel-rust --no-default-features --features minijinja
```

在开发（Debug）构建中，Laravel 会直接从扩展包目录读取内嵌文件，因此修改模板后无需重新编译即可生效（新增文件仍需重新编译）。

<a name="assets"></a>
## 前端资源

使用 `laravel::embed!` 内嵌样式表、脚本和图片，并通过 `app.routing().assets(..)` 注册。Laravel 会在 `/vendor/<namespace>/<path>` 路径下对外提供这些静态资源：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.routing().assets("inspire", laravel::embed!("public"));
}
```

在 Rust 代码或模板中使用 [`vendor_asset`](urls.md#package-assets) 引用扩展包资源：

```html
<link rel="stylesheet" href="{{ vendor_asset("inspire", "inspire.css") }}">
```

Laravel 会自动附加内容哈希查询字符串（`/vendor/inspire/inspire.css?id=34b6aba9…`）以实现缓存失效控制。应用可以通过在 `public/vendor/inspire/` 中放置同名文件来覆盖扩展包的任意静态资源。

<a name="building-assets-with-vite"></a>
### 使用 Vite 构建资源

如果你的扩展包使用 Vite 编译 JavaScript 或 CSS，请在发布前构建资源，将构建产物目录包含在发布的 crate 中，并使用 `laravel::embed!` 内嵌，这样使用方应用就无需安装 Node 或 Vite。

对于单入口文件，下面这份 Vite 8 配置会输出固定文件名（`dist/app.js` 和 `dist/style.css`）：

```js
import { defineConfig } from 'vite';

export default defineConfig({
    base: '/vendor/dashboard/',
    publicDir: false,
    build: {
        outDir: 'dist',
        cssCodeSplit: false,
        rolldownOptions: {
            input: 'resources/js/app.js',
            output: {
                entryFileNames: 'app.js',
                assetFileNames: '[name][extname]',
                codeSplitting: false,
            },
        },
    },
});
```

请在 JavaScript 入口文件中导入 CSS（`import '../css/app.css'`），并将 `base` 设为 `/vendor/<namespace>/`，以便正确解析字体和图片的相对 URL。随后注册构建目录并在视图中引入这些资源：

```rust
fn register(&self, app: &mut Registrar) {
    app.routing().assets("dashboard", laravel::embed!("dist"));
}
```

```html
<link rel="stylesheet" href="{{ vendor_asset("dashboard", "style.css") }}">
<script type="module" src="{{ vendor_asset("dashboard", "app.js") }}"></script>
```

<a name="including-the-build-in-the-published-crate"></a>
#### 将构建产物包含在发布的 Crate 中

由于应用在编译你的扩展包时 `embed!` 需要读取构建后的文件，即使 `.gitignore` 忽略了 `dist/`，也必须在 `Cargo.toml` 中显式包含 `dist/**`：

```toml
[package]
include = ["src/**", "resources/views/**", "dist/**", "Cargo.toml", "README.md", "LICENSE"]
```

在执行 `cargo publish` 之前，先运行 `npx vite build` 构建前端包，然后运行 `cargo package --list` 打印 Cargo 将打包进 `.crate` 归档的所有文件，确认 `dist/app.js`、`dist/style.css` 和视图文件均已包含在内（且没有包含 `node_modules/`）：

```shell
npx vite build
cargo package --list
```

<a name="migrations"></a>
## 数据库迁移

需要创建数据库表的扩展包可以自带[迁移文件](migrations.md)，并通过 `app.migrations()` 注册。在应用中运行 `migrate` 时，扩展包与应用自身的迁移会按文件名顺序一并执行：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.migrations().add(laravel::db::migrations!("database/migrations"));
}
```

由于 `laravel::db::migrations!` 在编译期扫描 `database/migrations` 目录，除非你指示 Cargo 监听该目录，否则它不会自动感知新增的迁移文件。请在扩展包 crate 根目录下添加一个 `build.rs` 文件，让 Cargo 在迁移文件被添加、编辑或重命名时重新编译：

```rust
// build.rs
fn main() {
    println!("cargo::rerun-if-changed=database/migrations");
}
```

<a name="commands"></a>
## 命令与定时任务

扩展包可以注册自己的[控制台命令](console.md#writing-commands)，只要应用安装了该扩展包的服务提供者，就能立即获得新的 CLI 命令。使用 `#[command]` 在扩展包中定义命令函数，并通过 `Inject<T>` 注入所需的服务：

```rust
use laravel::console::{Console, command};
use laravel::container::Inject;

/// 列出所有励志名言。
#[command("inspire:list")]
pub async fn list_quotes(console: &mut Console, quotes: Inject<Quotes>) {
    for quote in quotes.all() {
        console.line(quote);
    }
}
```

若要注册扩展包的 `#[command]` 函数，请在服务提供者的 `register` 方法中调用 `app.discover(env!("CARGO_CRATE_NAME"))`（或者通过 `app.commands().add::<ListQuotes>()` 显式注册[命令结构体](console.md#command-structs)）。如果使用方应用定义了同名命令，应用的命令会覆盖扩展包的命令。

如果扩展包需要定期执行后台任务，还可以在服务提供者的 `register` 方法中通过 `app.schedule()` 注册[定时任务](scheduling.md)：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

impl ServiceProvider for BillingServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.schedule()
            .command("billing:sync-invoices")
            .daily_at("08:00");
    }
}
```

每当宿主应用运行任务调度器时，扩展包注册的定时任务都会自动执行。

<a name="errors"></a>
## 错误处理

使用 [`#[derive(Status)]`](errors.md#errors-with-their-own-status) 为扩展包的领域错误关联 HTTP 状态码，这样使用方应用就无需手动为每个错误映射状态码：

```rust
use laravel::errors::Status;

#[derive(Debug, thiserror::Error, Status)]
#[error("The card was declined.")]
#[status(402)]
pub struct CardDeclined;
```

如需更精细的错误处理，请在服务提供者的 `register` 方法中使用 `app.errors()`（它暴露了与应用 `with_errors` 相同的 `Errors` 构建器）。例如，一个计费扩展包可以抑制预期内拒付错误的日志上报、防止敏感支付字段进入闪存旧输入，并为 API 请求渲染结构化的 JSON 响应：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;
use laravel::prelude::*;
use serde_json::json;

impl ServiceProvider for BillingServiceProvider {
    fn register(&self, app: &mut Registrar) {
        let errors = app.errors();

        errors.dont_report::<CardDeclined>();
        errors.dont_flash(["card.number", "card.cvc"]);

        errors.render(|error: &CardDeclined, request, status| {
            if !request.wants_json() {
                return None;
            }

            let body = json!({
                "error": "card_declined",
                "message": error.to_string(),
            });

            Some((status, Json(body)).into_response())
        });
    }
}
```

由于使用方应用的 `with_errors` 回调在所有服务提供者之后运行，因此对于同一错误类型，应用自身的状态码映射和渲染器始终优先于扩展包的默认设置。

<a name="logging"></a>
## 日志

扩展包可以通过 `app.logging()` 挂载自定义 `tracing` layer（例如错误追踪器或遥测导出器）：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    if app.config().section::<TelemetryConfig>().enabled {
        app.logging().layer(telemetry_layer());
    }
}
```

关于如何构建和过滤自定义 `tracing` layer，请参阅日志指南中的[将日志发送到外部服务](logging.md#sending-logs-elsewhere)。

<a name="checks-at-boot"></a>
## 启动时检查

从 `boot` 返回错误会阻止应用启动，从而在部署阶段而不是等到第一个请求到来时就发现错误配置：

```rust
use laravel::container::Container;
use laravel::http::HeaderValue;

async fn boot(&self, app: &Container) -> laravel::Result<()> {
    if !app.config().section::<InspireConfig>().header {
        return Ok(());
    }

    let quotes = app.resolve::<Quotes>().await?;

    if let Some(quote) = quotes
        .all()
        .iter()
        .find(|quote| HeaderValue::from_str(quote).is_err())
    {
        return Err(laravel::abort_with(
            500,
            format!("The quote `{quote}` can't be sent in a header."),
        ));
    }

    Ok(())
}
```

启动错误会指明你的服务提供者名称，让开发者一眼就能定位出问题的扩展包。请将 `boot` 专用于这类启动检查；注册逻辑应留在 `register` 中，服务初始化则应放在服务工厂函数里。

<a name="testing-packages"></a>
## 测试扩展包

请将扩展包的集成测试放在 crate 根目录的 `tests/` 目录下（例如 `tests/package.rs`）。由于 Cargo 会将 `tests/` 中的文件作为独立 crate 编译，测试代码会像真实的使用方应用一样通过公开 API 来调用你的扩展包。

如果测试需要用到扩展包在 `[dependencies]` 中未启用的 Laravel feature（例如用于渲染 `.html` 视图的 `minijinja`），请将其添加到 `Cargo.toml` 的 `[dev-dependencies]` 下，这样安装你扩展包的应用就不会被迫引入它：

```toml
# Cargo.toml
[dev-dependencies]
laravel-rust = { version = "0.1", default-features = false, features = ["minijinja"] }
```

与应用不同，扩展包没有 `src/app.rs` 或 `src/testing.rs`。你需要在 `tests/package.rs` 中定义 `configure` 和 `create` 辅助函数，使用 `for_testing(env!("CARGO_MANIFEST_DIR"))` 构建一个最小化测试应用并注册你的服务提供者，然后将 `create` 传给 `#[laravel::test(app = create)]`：

```rust
// tests/package.rs
use example_package::{InspireConfig, InspireServiceProvider};
use laravel::foundation::ApplicationBuilder;
use laravel::testing::prelude::*;

fn configure() -> ApplicationBuilder {
    Application::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_providers(|providers| {
            providers.add(InspireServiceProvider);
        })
}

fn create() -> Application {
    configure().create()
}

#[laravel::test(app = create)]
async fn the_package_route_and_assets_work(app: Application) {
    let response = app.get("/inspire").await;

    response.assert_ok();
    assert!(response.header("x-inspiration").is_some());

    app.get("/vendor/inspire/inspire.css")
        .await
        .assert_ok()
        .assert_header("content-type", "text/css");
}
```

`#[laravel::test(app = create)]` 会为每个测试调用一次 `create()`，使每个测试都在 `testing` 环境中引导一个独立的隔离应用，并配备全新的加密密钥和针对未设置项的内存回退配置。请提取这样的辅助函数，而不要在多个测试间共享同一个已引导的 `Application`：为每个测试分配独立的应用可以确保 Session、缓存、时钟、Fake 模拟和配置覆盖相互隔离，从而安全地并行运行测试。

让 `configure()` 返回 `ApplicationBuilder` 可以为你提供一处统一设置共享测试默认项的位置，例如用 `.with_envs(..)` 设置测试环境变量、为包含[迁移](#migrations)的扩展包调用 `.refresh_database()`，或者通过 `.with_routing(..)` 添加宿主应用路由以验证扩展包中间件和注入的服务：

```rust
use example_package::{InspireServiceProvider, Quotes};
use laravel::container::Inject;
use laravel::foundation::ApplicationBuilder;
use laravel::testing::prelude::*;

fn configure() -> ApplicationBuilder {
    Application::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_providers(|providers| {
            providers.add(InspireServiceProvider);
        })
        .with_routing(|routing, _| {
            routing.web(|route| {
                route.get("/host", async |quotes: Inject<Quotes>| {
                    quotes.all().join("\n")
                });
            });
        })
}
```

当测试套件扩展到 `tests/` 下的多个文件时，由于 Cargo 会将每个文件编译为独立 crate，请将 `configure()` 和 `create()` 作为 `pub` 函数移至 `tests/common/mod.rs`，在各个测试文件中声明 `mod common;`，并将 `common::create` 传给 `#[laravel::test]`：

```rust
// tests/middleware.rs
mod common;

use laravel::testing::prelude::*;

#[laravel::test(app = common::create)]
async fn web_responses_include_the_inspiration_header(app: Application) {
    let response = app.get("/host").await;

    response.assert_ok();
    assert!(response.header("x-inspiration").is_some());
}
```

当单个测试需要自定义环境变量或配置覆盖时，只需省略 `#[laravel::test]` 上的 `Application` 参数，并在测试内部基于 `configure()` 构建定制的应用：

```rust
#[laravel::test]
async fn disabling_the_header_skips_the_middleware() {
    let response = configure()
        .with_envs([("INSPIRE_HEADER", "false")])
        .create()
        .get("/inspire")
        .await;

    response.assert_ok();
    assert_eq!(response.header("x-inspiration"), None);
}
```

同样地，若要测试[启动检查](#checks-at-boot)是否能正确拦截无效配置，可以直接调用 `.create().boot().await` 并断言引导失败：

```rust
#[laravel::test]
async fn invalid_quotes_stop_the_application_from_booting() {
    let error = configure()
        .with_config(|config, _| {
            config.set(InspireConfig {
                header: true,
                quotes: vec!["Line one\nLine two".to_owned()],
            });
        })
        .create()
        .boot()
        .await
        .expect_err("booting should fail")
        .to_string();

    assert!(error.contains("can't be sent in a header"));
}
```

使用 `cargo test` 运行扩展包的测试套件。若想了解更多 HTTP 断言、认证辅助函数和子系统 Fake 模拟功能，请参阅[测试指南](testing.md)。
