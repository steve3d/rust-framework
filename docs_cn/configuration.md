# 配置

- [简介](#introduction)
- [环境配置](#environment-configuration)
    - [判断当前环境](#determining-the-current-environment)
- [配置文件](#config-files)
    - [读取环境变量](#reading-environment-variables)
    - [访问配置值](#accessing-configuration-values)
- [自定义配置段](#your-own-config-sections)
- [调试模式](#debug-mode)
- [基础路径](#the-base-path)
- [测试中的配置](#configuration-in-tests)

<a name="introduction"></a>
## 简介

你的应用总有一些在本地机器与线上服务器之间各不相同的设置，例如数据库凭据、邮件服务器以及调用第三方服务的密钥。Laravel 会从环境变量中读取大多数此类配置，因此你很少需要手写配置代码。

当某项配置无法仅靠一个环境变量表达时（例如添加第二个数据库连接），你可以更新 `src/config/` 中的某个配置文件，或者新增一个自己的配置文件。每一项配置都是强类型字段，因此拼写错误会在编译期直接报错，而不会变成静默失效的隐患。

<a name="environment-configuration"></a>
## 环境配置

根据应用所处的运行环境使用不同的配置往往非常有用。例如，你可能在本地使用内存缓存，而在生产环境中使用 Redis。

Laravel 从应用根目录的 `.env` 文件中读取环境变量。新建的应用自带一个包含最常用变量的 `.env.example` 文件，安装器会自动将其复制为 `.env`。如果是团队协作开发，请及时更新 `.env.example` 中的占位值，让每位成员都清楚应用需要哪些环境变量。

服务器或进程管理器设置的环境变量优先级高于 `.env`，因此在生产环境中你可以直接在服务端环境里配置这些变量。

> [!WARNING]
> `.env` 文件包含加密密钥和数据库密码等敏感信息，切勿将其提交到版本控制系统中。

如果配置值包含空格，请用双引号括起来。配置值也可以通过 `${NAME}` 引用另一个环境变量。如果值中包含 `$` 字符（例如密码），请使用单引号括起以保持原样：

```ini
APP_NAME="My Application"
MAIL_FROM_NAME="${APP_NAME} Support"
DATABASE_URL='postgres://app:s3cr$t@127.0.0.1/app'
```

<a name="determining-the-current-environment"></a>
### 判断当前环境

`APP_ENV` 变量指定了应用当前运行的环境名称。本地开发请设为 `local`，服务器上请设为 `production`。当未设置 `APP_ENV` 时，应用默认以 `production` 模式运行。

Laravel 在生产环境下会更加谨慎。例如：

- 可能会破坏数据的命令（如 [`migrate`](migrations.md#running-migrations-in-production)）在执行前会要求你确认。
- Laravel [仅响应](middleware.md#trusting-hosts) `APP_URL` 及其子域名对应的主机请求。

你还可以限制[定时任务](scheduling.md#additional-constraints)仅在特定环境下运行。测试代码则始终在 `testing` 环境中运行。

你可以在应用中的任何位置（例如处理器中）检查当前环境：

```rust
use laravel::config::app::Environment;

let environment = &laravel::config().app.env;

if environment.is_local() {
    // 当前处于 local 环境...
}

if matches!(environment, Environment::Local | Environment::Staging) {
    // 当前处于 local 或 staging 环境...
}
```

<a name="config-files"></a>
## 配置文件

环境变量能够满足绝大多数配置需求，但有些场景仍需要通过代码来配置，例如额外的缓存存储（Cache Store）或第二个数据库连接。此时可以在 `src/config/` 目录下编写配置文件。新建的应用中已经包含了数据库和 CORS 的配置文件，你也可以直接修改它们。

配置文件本质上是一个标注了 `#[config::section]` 的函数，它接收环境对象并返回框架的某个配置段（Section）。例如，若要在 `src/config/database.rs` 中为报表数据库添加第二个连接，可以从 `Database::from_env(env)` 出发并注册额外的连接：

```rust
// src/config/database.rs
use laravel::config::database::{ConnectionConfig, Database};
use laravel::config::{self, Env};

#[config::section]
fn database(env: &Env) -> Database {
    let mut database = Database::from_env(env);

    database.add_connection(
        "reporting",
        ConnectionConfig::new(env.get("REPORTING_DATABASE_URL").unwrap_or_default()),
    );

    database
}
```

`Database::from_env` 会从 `DB_CONNECTION`、`DATABASE_URL` 和 `DB_MAX_CONNECTIONS` 中读取默认连接配置。有关数据库连接的详细信息，请参阅[数据库指南](database.md#configuration)。

当你新建一个配置文件（例如 `src/config/cache.rs`）时，别忘了在 `src/config/mod.rs` 中添加对应的 `mod` 声明：

```rust
// src/config/mod.rs
mod cache;
```

<a name="reading-environment-variables"></a>
### 读取环境变量

配置文件通过 `Env` 参数读取环境变量。`get` 方法会自动将变量转换为你所需的类型，例如数字、`bool` 或 `Driver`。如果该变量未设置，它会返回 `None`，因此你可以顺便接上默认值：

```rust
let lifetime: u64 = env.get("SESSION_LIFETIME").unwrap_or(120);
let domain: Option<String> = env.get("SESSION_DOMAIN");
```

<a name="required-variables"></a>
对于应用不可或缺的变量（例如 API 密钥），请改用 `require` 读取：

```rust
let stripe_key: String = env.require("STRIPE_KEY");
```

如果缺少必需变量，或者某个变量的值不合法（例如 `APP_DEBUG=maybe`），应用将拒绝启动并列出所有问题：

```text
the environment is invalid:
  - `APP_DEBUG` is set to `maybe`, which is invalid: provided string was not `true` or `false`
  - `STRIPE_KEY` is required, but isn't set
```

<a name="accessing-configuration-values"></a>
### 访问配置值

在应用的任意位置（如处理器、中间件或控制台命令中），都可以调用 `laravel::config()` 来读取配置。框架的每个子系统都有各自的配置段（如 `app`、`session` 或 `mail`），每项设置都是其上的一个字段：

```rust
use laravel::prelude::*;

pub async fn show() -> String {
    let config = laravel::config();

    format!("Welcome to {}", config.app.name)
}
```

你为自己应用添加的设置（例如 Stripe 密钥）存放在[自定义配置段](#your-own-config-sections)中。你可以通过类型来读取它们：在处理器中使用 `Section<Stripe>` 提取器，在其他地方则调用 `laravel::config().section::<Stripe>()`。框架内置的配置段同样支持这种方式，例如 `Section<App>` 会向处理器注入 `app` 配置段。

扩展包用于接入应用的[服务提供者（Service Providers）](packages.md#service-providers)是个例外。它们在应用启动期间运行，此时 `laravel::config()` 尚未就绪，因此需要改为从传入的 `app` 参数中读取配置。此时配置已经解析完毕，服务提供者可以根据配置决定要注册哪些内容——比如只在本地开发环境注册某个路由：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

pub struct MailPreviewServiceProvider;

impl ServiceProvider for MailPreviewServiceProvider {
    fn register(&self, app: &mut Registrar) {
        if app.config().app.env.is_local() {
            app.routing().web(|route| {
                route.get("/mail-preview", mail_preview::show);
            });
        }
    }
}
```

<a name="your-own-config-sections"></a>
## 自定义配置段

当应用需要调用第三方服务（如 Stripe）时，通常需要配置服务密钥以及超时时间等专属参数。你可以为这些配置定义一个自定义配置段：即一个派生了 `Section` 的结构体，并在每个字段上标注它所读取的环境变量名称。

新建应用中的 `src/config/services.rs` 已经包含了一个 Sentry 配置段作为示例。这里是存放各类第三方服务凭据的理想位置，但你并非必须放在这里。要添加 Stripe 配置，只需在 Sentry 旁边新增一个结构体：

```rust
// src/config/services.rs
use laravel::config::Section;
use laravel::time::ExactDuration;

#[derive(Clone, Section)]
pub struct Stripe {
    /// Stripe's secret key.
    #[env("STRIPE_KEY", required)]
    pub key: String,

    /// The account to send payouts to, if any.
    #[env("STRIPE_ACCOUNT")]
    pub account: Option<String>,

    /// How long to wait for Stripe before giving up.
    #[env("STRIPE_TIMEOUT", seconds, default = 10)]
    pub timeout: ExactDuration,
}
```

你无需手动注册该配置段。Laravel 会在应用启动时自动从环境中读取它；并且由于 `STRIPE_KEY` 标记为 [required](#required-variables)，如果缺少该变量，应用将无法启动。

`timeout` 字段展示了配置段如何解析时间长度。环境变量本身是纯文本，因此 `seconds` 表示 `STRIPE_TIMEOUT=30` 代表 30 秒；若未设置该变量，则由 `default = 10` 指定默认值为 10 秒。无论哪种情况，该字段都会得到一个 [`ExactDuration`](time.md#lengths-of-time) 类型，可以直接传给 [HTTP 客户端](http-client.md)，正如下面的处理器所示。

每个字段上的 `#[env(..)]` 属性都以变量名为首参数，后面可跟以下任意选项：

| 选项 | 含义 | 示例 |
| --- | --- | --- |
| `required` | 未设置该变量时应用将拒绝启动 | `#[env("STRIPE_KEY", required)]` |
| `default = ..` | 变量未设置时使用的默认值 | `#[env("STRIPE_REGION", default = "us")]` 得到 `"us"` |
| `seconds`, `minutes` | 变量值为整数秒或整数分钟 | `#[env("STRIPE_TIMEOUT", seconds)]` 将 `STRIPE_TIMEOUT=30` 解析为 30 秒 |
| `separator = ","` | 变量为列表字符串，按分隔符拆分为 `Vec<String>` 字段 | `#[env("ADMIN_ROLES", separator = ",")]` 将 `ADMIN_ROLES=admin,editor` 解析为 `["admin", "editor"]` |

要在处理器中使用自定义配置段，只需将其作为 `Section` 参数接收即可：

```rust
use laravel::config::Section;
use laravel::http::client;
use laravel::prelude::*;

use crate::config::services::Stripe;

pub async fn store(stripe: Section<Stripe>) -> laravel::Result<Redirect> {
    client::post("https://api.stripe.com/v1/payment_intents")
        .token(&stripe.key)
        .timeout(stripe.timeout)
        .form([("amount", "2000"), ("currency", "usd")])
        .await?;

    Ok(Redirect::back())
}
```

在处理器之外（例如队列任务或控制台命令中），可以通过 `section` 方法从配置中读取：

```rust
let key = &laravel::config().section::<Stripe>().key;
```

<a name="debug-mode"></a>
## 调试模式

`APP_DEBUG` 控制着程序出错时向用户展示多少信息。开启调试模式后，服务器错误会渲染一个详细的页面，展示错误信息、原因链、匹配的路由以及请求详情。调试模式还支持在不重启服务端的情况下热加载视图模板的修改。新应用的 `.env.example` 默认在本地开发时开启调试模式。

> [!WARNING]
> 在生产环境中请务必将 `APP_DEBUG` 设为 `false`。调试页面可能会向外部用户暴露应用的敏感信息。

<a name="the-base-path"></a>
## 基础路径

应用会将相关文件存放在 `public`、`storage` 和 `resources` 目录中。要构建指向这些目录的路径，请使用 `app` 配置段提供的辅助方法：

```rust
let app = &laravel::config().app;

let invoice = app.storage_path("app/invoices/1234.pdf");
let logo = app.public_path("images/logo.svg");
```

Laravel 默认在应用启动时的工作目录下查找这些目录。如果进程管理器是从其他目录启动应用的，请在进程管理器的环境变量中设置 `APP_BASE_PATH`：

```ini
APP_BASE_PATH=/srv/my-app
```

在 `.env` 中设置 `APP_BASE_PATH` 是无效的，因为 Laravel 本身就需要从应用启动目录中读取 `.env`。另一种做法是直接从应用所在目录启动进程，例如通过 systemd 的 `WorkingDirectory=` 或容器的 `WORKDIR` 来指定工作目录。

<a name="configuration-in-tests"></a>
## 测试中的配置

每个测试都会获得一份独立的配置实例，因此在一个测试中修改配置绝不会影响其他测试。测试会读取你的 `.env` 文件（若存在 `.env.testing` 则优先读取它），并应用 `src/testing.rs` 中的覆盖配置。[测试指南](testing.md#configuring-your-tests)列出了新应用默认的测试覆盖项。

如果想为单个测试修改某个环境变量，可以在测试文件中编写一个函数，使用 `with_env` 构建应用实例，然后在测试属性中指定该函数名：

```rust
use laravel::testing::prelude::*;

fn short_sessions() -> Application {
    app::testing::configure().with_env("SESSION_LIFETIME", "5").create()
}

#[laravel::test(app = short_sessions)]
async fn sessions_expire_after_five_minutes(app: Application) {
    assert_eq!(app.config().session.lifetime, 5.minutes());
}
```

`with_env` 仅修改你指定的变量，其他所有设置均保留来自 `.env` 和 `src/testing.rs` 的值。
