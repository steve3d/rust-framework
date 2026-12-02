# 日志

- [简介](#introduction)
- [配置](#configuration)
    - [日志级别](#log-levels)
    - [日志格式](#formats)
    - [日志通道](#channels)
    - [通道级别与格式](#channel-levels-and-formats)
- [编写日志消息](#writing-log-messages)
    - [结构化字段](#structured-fields)
- [请求上下文](#request-context)
    - [请求 ID](#request-ids)
    - [命令、队列任务与定时任务](#command-context)
    - [添加上下文](#adding-context)
- [错误与 Panic](#errors-and-panics)
- [框架日志输出](#framework-log-lines)
- [将日志发送到外部服务](#sending-logs-elsewhere)
    - [Sentry](#sentry)

<a name="introduction"></a>
## 简介

为了帮助你在程序出错时迅速查明应用内部发生了什么，Laravel 开箱即用地提供了结构化日志功能。你可以将日志写入标准错误（stderr）、按天轮转的日志文件，或同时输出到两者，并支持纯文本或 JSON 格式。Laravel 会自动为每条日志打上产生它的请求、命令或队列任务的标记，方便你在繁忙的生产日志中追踪单次操作的完整链路。

你可以使用 [`tracing`](https://docs.rs/tracing) crate 提供的宏来记录日志。由于 Laravel 基于 `tracing` 构建，依赖树中所有使用 `tracing` 的 crate（包括扩展包和 SQLx）都会以相同的格式写入相同的日志通道。

<a name="configuration"></a>
## 配置

新应用的 `.env` 文件默认配置 Laravel 将 `info` 及以上级别的日志输出到标准错误。除非启用了 `daily` 通道，否则 Laravel 不会写入本地日志文件。

```ini
LOG_CHANNEL=stderr
LOG_LEVEL=info
```

Laravel 在配置日志时会读取以下环境变量：

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `LOG_LEVEL` 或 `RUST_LOG` | 要记录的日志[级别](#log-levels) | `info` |
| `LOG_FORMAT` | 日志[格式](#formats)：`text` 或 `json` | `text` |
| `LOG_CHANNEL` | 要写入的[通道](#channels)，例如 `stderr,daily` | `stderr` |
| `LOG_DAILY_LEVEL`、`LOG_STDERR_LEVEL`、`LOG_STDOUT_LEVEL` | 单个[通道各自的级别](#channel-levels-and-formats) | `LOG_LEVEL` |
| `LOG_DAILY_DAYS` | `daily` 通道保留日志文件的天数，设为 `0` 表示全部保留 | `14` |

<a name="log-levels"></a>
### 日志级别

日志级别决定了 Laravel 记录哪些消息，从低到高依次为：`trace`、`debug`、`info`、`warn`、`error`。Laravel 会记录所配级别及更高级别的消息，因此设为 `info` 时会记录 `info`、`warn` 和 `error`。若要完全关闭日志，请将级别设为 `off`。

你还可以利用 `tracing` 的过滤语法为不同模块设置不同的日志级别。例如，下面的配置为你的应用开启 `debug` 日志，同时将 SQLx 保持在 `warn` 级别：

```ini
LOG_LEVEL=info,app=debug,sqlx=warn
```

`RUST_LOG` 支持完全相同的过滤语法。如果两个变量同时存在，`RUST_LOG` 优先级更高，因此你在 Shell 中导出的 `RUST_LOG` 会覆盖 `.env` 中的 `LOG_LEVEL`。

<a name="formats"></a>
### 日志格式

`text` 格式会为每条消息输出一行人类可读的文本，非常适合本地开发时在终端查看。`json` 格式则每行输出一个 JSON 对象，适合在生产环境中由日志聚合器采集和索引各个字段：

```ini
LOG_FORMAT=json
```

每条 JSON 日志都占单行输出。它以 UTC 时间的 `time` 开头，随后是 `level`（`trace`、`debug`、`info`、`warning` 或 `error`）、`message` 以及记录该日志的模块 `target`。写入该日志的请求、命令、定时任务、周期任务（Tick）、队列任务或工作流会紧随其后作为独立对象出现（例如 `request` 或 `job`），方便日志聚合器按 `request.path`、`job.queue` 或 `workflow.step` 等路径进行检索。日志自身的字段位于 `fields` 下，而你手动添加的[上下文值](#adding-context)则位于 `context` 下。为了便于阅读，下面的示例展开为了多行：

```json
{
    "time": "2026-11-25T15:02:58.476885Z",
    "level": "info",
    "message": "Order shipped",
    "target": "app::orders",
    "request": {
        "id": "4bf92f…",
        "method": "POST",
        "path": "/orders/42/ship",
        "route": "/orders/{order}/ship"
    },
    "fields": {
        "order.id": 42
    }
}
```

命令、定时任务、周期任务、队列任务或工作流会通过 `name` 字段标明自身，例如 `"job": {"name": "podcasts.process", "queue": "podcasts", …}` 或 `"workflow": {"name": "orders.fulfil", "run": "…", "step": "charge", "attempt": 1}`。在 [Laravel Cloud](https://laravel.com/cloud) 上，`laravel-cloud-socket` 通道会将这些日志直接发送到 Cloud 的 Logs 页面，且请求对象还会附带 Cloud 的请求 ID（`cloud_request_id`）。当启用了 [OpenTelemetry 链路追踪](tracing.md)时，JSON 日志行还会包含 `trace_id` 和 `span_id`。

<a name="channels"></a>
### 日志通道

通道决定了 Laravel 将日志写入何处：

| 通道 | 输出目标 |
| --- | --- |
| `stderr` | 标准错误输出，进程管理器和容器通常从此处收集日志（默认值）。 |
| `stdout` | 标准输出。 |
| `daily` | 位于 `storage/logs` 中按天轮转的文件，例如 `laravel.2026-10-04.log`。 |

如需同时输出到多个通道，请在 `LOG_CHANNEL` 中用英文逗号分隔多个通道名称。

<a name="channel-levels-and-formats"></a>
### 通道级别与格式

默认情况下，`LOG_LEVEL` 和 `LOG_FORMAT` 对所有通道生效。如需为某个通道单独设置最低日志级别，可设置 `LOG_DAILY_LEVEL`、`LOG_STDERR_LEVEL` 或 `LOG_STDOUT_LEVEL`。

如果你想在本地额外保存一份警告和错误日志，可以在 `.env` 中将 `daily` 添加到 `LOG_CHANNEL`。下面的配置会在标准错误输出 `info` 及以上日志，而仅将警告和错误写入磁盘文件：

```ini
LOG_CHANNEL=stderr,daily
LOG_LEVEL=info
LOG_DAILY_LEVEL=warn
```

若要为不同通道分别指定格式，请在 `src/config/logging.rs` [配置文件](configuration.md#config-files)中进行配置。例如，以下配置让 `stderr` 保持纯文本，同时让按天轮转的日志文件输出 JSON 格式：

```rust
// src/config/logging.rs
use laravel::config::logging::{LogChannel, LogFormat, Logging};
use laravel::config::{self, Env};

#[config::section]
fn logging(env: &Env) -> Logging {
    Logging {
        channels: vec![
            LogChannel::stderr(),
            LogChannel::daily().level("warn").format(LogFormat::Json),
        ],
        ..Logging::from_env(env)
    }
}
```

别忘了在 `src/config/mod.rs` 中用 `mod logging;` 声明该模块。在代码中配置的通道会替代 `LOG_CHANNEL` 并忽略 `LOG_<CHANNEL>_LEVEL` 环境变量，因此请像上面那样通过 `.level(...)` 为每个通道指定级别。

<a name="writing-log-messages"></a>
## 编写日志消息

你可以在应用中的任何位置使用 `tracing` 的宏来记录日志，每个日志级别都对应一个宏：

```rust
tracing::trace!("Checking the post's tags");
tracing::debug!("Looking up the user");
tracing::info!("Post published");
tracing::warn!("The mail provider is slow");
tracing::error!("The welcome email couldn't be sent");
```

每条消息都会自动附带当前活跃请求、命令或队列任务的[上下文](#request-context)，因此你无需手动打印请求 ID 或路径。

<a name="structured-fields"></a>
### 结构化字段

当日志消息涉及文章或用户等具体记录时，请将其 ID 作为结构化字段传入，而不是拼接到消息字符串中。例如，下面这个处理器记录了用户发布每篇文章的事件：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn publish(
    Authenticated(user): Authenticated<User>,
    mut post: Post,
) -> laravel::Result<Redirect> {
    update!(post { published_at: laravel::now() }).await?;

    tracing::info!(post.id = post.id, user.id = user.id, "Post published");

    Ok(Redirect::back())
}
```

在 `text` 格式下，这些字段会跟在消息后面；而在 `json` 格式下，每个字段都会成为 `fields` 对象中的一个键，方便日志聚合器检索与文章 `42` 相关的所有事件：

```text
INFO request{id=4bf92f… method=POST path=/posts/42/publish route=/posts/{post}/publish}: app::http::handlers::posts: Post published post.id=42 user.id=7
```

结构化字段可直接接收数字、字符串和布尔值。若要通过 `Display` 或 `Debug` 实现记录其他类型，请在字段前加上 `%`（使用 `Display`）或 `?`（使用 `Debug`）。不加前缀直接传入 `Timestamp` 等类型将无法通过编译：

```rust
tracing::warn!(%user.email, ?user.email_verified_at, "The welcome email bounced");
```

<a name="request-context"></a>
## 请求上下文

由于应用会并发处理大量请求，不同请求产生的日志行会交错出现。为了帮助你追踪单个请求，Laravel 会在一个包含请求 `id`、`method`、`path` 和 `route` 的 `request` span 中执行每个请求。该请求期间输出的每一条日志（无论是来自你的应用还是第三方扩展包）都会自动继承这些字段：

```text
INFO request{id=4bf92f3577b34da6a3ce929d0e0e4736 method=GET path=/users/1 route=/users/{user}}: app::users: Looking up the user
```

请求结束时，Laravel 还会输出一条汇总日志，记录请求的[状态码与耗时](#framework-log-lines)。对于[流式响应](responses.md#streamed-responses)、文件下载或[事件流](responses.md#event-streams)，Laravel 会在最后一个数据块发送完毕后才写入该行，以确保耗时统计覆盖整个响应过程。如果客户端在响应完成前断开连接，Laravel 会将状态码记录为 `499`。

<a name="request-ids"></a>
### 请求 ID

每个响应都会在 `X-Request-Id` 响应头中附带请求 ID，因此当用户反馈报错时，你可以凭该 ID 在日志中快速检索。如果请求到达时已经带有 `X-Request-Id` 请求头（例如由负载均衡器生成），Laravel 会保留该值。要在处理器内部读取请求 ID，只需接收 `RequestId` 参数：

```rust
use laravel::http::RequestId;

pub async fn show(id: RequestId) -> String {
    format!("Your request was {id}")
}
```

<a name="command-context"></a>
### 命令、队列任务与定时任务

在 HTTP 请求之外运行的工作同样拥有 span。每条控制台命令都在一个记录了命令名称的 `command` span 中运行：

```text
INFO command{command=reports:generate}: app::reports: Generating the monthly report
```

像 `serve`、`schedule:work` 和 `queue:work` 这类[常驻命令](console.md#long-running-commands)不会将整个生命周期包裹在单个 `command` span 中；相反，它们每次执行的单个请求、[定时任务](scheduling.md)或[队列任务](queues.md)都会运行在各自的独立 span 中：`scheduled_task` span 会记录任务描述，而 `job` span 会记录任务的 ID、名称、连接、队列和尝试次数。

<a name="adding-context"></a>
### 添加上下文

有时你希望请求期间输出的所有日志都包含某些共享信息，例如多租户应用中的当前租户。凡是通过 [`laravel::context::add`](context.md#adding-to-the-context) 添加的上下文值，都会自动附带到该请求后续的每一条日志中（包括上报的错误）。在 `text` 格式下，上下文字段出现在消息字段之后；在 `json` 格式下，它们位于日志条目的 `context` 对象中：

```text
INFO request{id=4bf92f… method=POST path=/posts/42/publish route=/posts/{post}/publish}: app::http::handlers::posts: Post published post.id=42 user.id=7 tenant="acme"
```

如果只想存储上下文值而不将其写入日志，请改用 [`add_hidden`](context.md#hidden-values)。

<a name="errors-and-panics"></a>
## 错误与 Panic

[错误处理器](errors.md)会以 `error` 级别记录每一个 `5xx` 服务端故障。日志的消息为错误本身的消息，字段中则记录了错误类型、源码位置、请求上下文以及原因链（如果有）。当处理器发生 panic 时，日志条目还会包含触发 panic 的文件与行号：

```text
ERROR request{id=… method=GET path=/reports}: laravel::errors: No such file or directory (os error 2) type="core::io::error::Error" location=src/http/handlers/reports.rs:42:31
ERROR request{id=… method=GET path=/reports}: laravel::errors: panic at src/http/handlers/reports.rs:42:9: the disk is full type="laravel::errors::panic::Panic" location=src/http/handlers/reports.rs:42:9
```

在 `json` 格式下，错误的类型、位置和原因链会放在条目的 `error` 对象中，而非 `fields` 中：

```json
{"time": "2026-11-25T15:02:58.476885Z", "level": "error", "message": "the report couldn't be read", "target": "laravel::errors", "error": {"type": "core::io::error::Error", "location": "src/http/handlers/reports.rs:42:31", "causes": ["No such file or directory (os error 2)"]}, "request": {"id": "4bf92f…", "method": "GET", "path": "/reports", "route": "/reports"}}
```

错误处理器仅记录 `5xx` 故障。诸如 `404` 或验证失败之类的客户端错误属于预期结果，不会产生 `error` 级别日志。如果你希望将某种特定的服务端错误也排除在日志之外，可以[按类型忽略它](errors.md#ignoring-errors-by-type)。

<a name="framework-log-lines"></a>
## 框架日志输出

Laravel 会在 `laravel::` 目标下记录自身内部活动。其中大多数日志处于 `debug` 级别，因此在默认的 `info` 级别下保持静默。若想查看它们，请在 `LOG_LEVEL` 中调高对应目标的级别。例如，下面的过滤器会记录每一条数据库查询和缓存操作：

```ini
LOG_LEVEL=info,laravel::cache=debug,sqlx::query=debug
```

| 目标 | 级别 | 记录内容 |
| --- | --- | --- |
| `laravel::request` | 本地为 `info`，其他环境为 `debug` | 每个已完成的请求，包含 `status` 和 `duration_ms` |
| `laravel::console` | `debug` | 每条已完成的[控制台命令](console.md)，包含 `exit_code` 和 `duration_ms` |
| `laravel::queue` | `debug` | 每个已处理的[队列任务](queues.md)，包含 `outcome` 和 `duration_ms` |
| `laravel::workflow` | `warn` | 每次失败且将重试的[工作流](workflows.md)步骤尝试，包含 `run`、`step` 和 `error` |
| `laravel::http::client` | `debug` | 每次已完成的[外部 HTTP 请求](http-client.md)，包含 `status`（或 `error`）和 `duration_ms` |
| `laravel::cache` | `debug` | [缓存](cache.md#logging)读取、写入或移除的每个键 |
| `laravel::redis` | `debug` | 每条 [Redis](redis.md) 命令（不含参数） |
| `laravel::mail` | `debug` | [邮件发送器](mail.md#tracing-and-logging)发出的每封邮件 |
| `laravel::view` | `debug` | 每个渲染的[视图](views.md)，包含 `duration_ms` |
| `sqlx::query` | `debug` | 每条[数据库](database.md)语句（耗时超过 1 秒的语句以 `warn` 级别记录） |

请求汇总日志仅在 `APP_ENV` 为 `local` 时以 `info` 级别输出，方便你在本地开发时在终端实时观察请求。在生产环境中，托管平台的访问日志通常已经记录了每次请求，因此 Laravel 将其降为 `debug` 级别以避免重复记录。如果应用前方没有任何组件记录访问日志，你可以手动重新开启：

```ini
LOG_LEVEL=info,laravel::request=debug
```

<a name="sending-logs-elsewhere"></a>
## 将日志发送到外部服务

除了写入标准输出或本地文件，你可能还希望将错误转发到外部错误追踪服务以便及时向团队告警。任何集成了 `tracing` 的服务，都可以通过在 `src/app.rs` 的 `with_logging` 中注册 `tracing` layer 来接收日志。自定义 layer 默认会接收所有级别的事件，因此请使用 `tracing_subscriber` 的 `with_filter` 附加过滤条件。

[服务提供者](packages.md#service-providers)也可以在其 `register` 方法中通过 `app.logging()` 注册 layer。关于从扩展包注册 layer 的更多内容，请参阅扩展包开发指南的[日志](packages.md#logging)一节。如果你想导出分布式链路追踪数据而非日志消息，请参阅[链路追踪指南](tracing.md)。

<a name="sentry"></a>
### Sentry

若要将错误发送到 [Sentry](https://sentry.io)，请在 `Cargo.toml` 中添加 `sentry` crate（启用 `tracing` feature）和 `tracing-subscriber`。然后在 `src/app.rs` 中注册用于捕获错误的 Sentry `tracing` layer，并在启动钩子中初始化 Sentry：

```rust
// src/app.rs
use laravel::prelude::*;
use tracing_subscriber::Layer;
use tracing_subscriber::filter::LevelFilter;

Application::configure()
    .with_logging(|logging, _| {
        logging.layer(
            sentry::integrations::tracing::layer().with_filter(LevelFilter::ERROR),
        );
    })
    .with_services(|app| {
        app.singleton(|_| async { Ok(sentry::init(sentry::ClientOptions::new())) });
    })
    .booted(|app| async move { app.resolve::<sentry::ClientInitGuard>().await.map(drop) })
```

请务必在 `booted` 钩子而非 `main` 中初始化 Sentry。Laravel 会在引导启动前将 `.env` 加载到进程环境中，这样 `sentry::init` 才能读取到其中定义的 `SENTRY_DSN`。将 `ClientInitGuard` 存入服务容器可以确保应用退出时 Sentry 会刷新并发送所有待处理的事件，防止短生命周期的控制台命令丢失报错。

由于错误处理器会以 `error` 级别记录所有服务端故障，这些故障会连同你手动记录的错误一起进入 Sentry。需要注意的是，Sentry 的 tracing layer 不会自动包含你[添加到请求上下文中的值](#adding-context)。若要附带这些上下文值（或将故障转发给没有提供 tracing layer 的服务），请注册一个错误[上报器](errors.md#reporting-errors)，并在其中通过 `context::all()` 读取它们。
