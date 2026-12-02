# 链路追踪

- [简介](#introduction)
- [导出追踪数据](#exporting-traces)
    - [Sentry](#sentry)
    - [采样](#sampling)
- [追踪范围](#whats-traced)
- [自定义 Span](#your-own-spans)
- [跨服务链路追踪](#traces-across-services)
- [其他导出方式](#exporting-another-way)

<a name="introduction"></a>
## 简介

当某个页面或 API 接口变慢时，链路追踪（Trace）能精确告诉你时间究竟花在了哪里。每个请求都会生成一条时间线，由每次数据库查询、缓存查找和外部 HTTP 请求的计时 Span 组成，让你轻松定位性能瓶颈。Laravel 使用 [OpenTelemetry](https://opentelemetry.io) 将追踪数据导出到任何支持 OTLP 协议的工具，例如 Sentry 或 Grafana。

你无需手动为应用插桩即可开始使用。请求、控制台命令、队列任务、数据库查询以及[追踪范围](#whats-traced)中列出的所有操作都会自动发出 Span，只要启用导出器，追踪数据就会立刻开始上报。

<a name="exporting-traces"></a>
## 导出追踪数据

要导出追踪数据，请在 `Cargo.toml` 中为 `laravel-rust` 添加 `opentelemetry` feature：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["database-postgres", "opentelemetry"] }
```

随后在 `.env` 文件中配置 OpenTelemetry 的标准环境变量。只要配置了接收端点，Laravel 就会立即开始导出追踪数据：

```ini
OTEL_SERVICE_NAME=storefront
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

若想在本地体验链路追踪，可以通过 Docker 运行 [Jaeger](https://www.jaegertracing.io)。它会在上述端点接收追踪数据，并在 `http://localhost:16686` 提供可视化界面：

```shell
docker run --rm -p 4318:4318 -p 16686:16686 jaegertracing/jaeger
```

以下是大多数应用会配置的环境变量：

| 变量 | 作用 |
| --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | 接收追踪数据的基础 URL，Laravel 会自动追加 `/v1/traces`。 |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | 接收追踪数据的完整 URL，不再向基础 URL 追加 `/v1/traces`。 |
| `OTEL_EXPORTER_OTLP_HEADERS`、`OTEL_EXPORTER_OTLP_TRACES_HEADERS` | 需要附带的请求头，例如 API 密钥：`x-api-key=secret`。 |
| `OTEL_SERVICE_NAME` | 追踪工具用于归类追踪数据的服务名称，默认为 `APP_NAME`。 |
| `OTEL_RESOURCE_ATTRIBUTES` | 额外的服务属性，例如 `deployment.environment.name=production`。 |
| `OTEL_SDK_DISABLED` | 设为 `true` 可在不删除端点配置的情况下禁用导出。 |

Laravel 会在后台批量打包并导出 Span，因此传入请求绝不会等待追踪工具响应。如果收集器暂时不可达，应用仍会继续运行并记录错误日志。在控制台命令退出或服务器停机前，Laravel 会刷新并发送所有缓冲中的 Span。

<a name="sentry"></a>
### Sentry

[Sentry](https://sentry.io) 支持通过 OTLP 接收追踪数据。在项目设置的 **Client Keys (DSN)** 中找到项目的 OTLP traces 端点和公钥，然后添加到 `.env` 中：

```ini
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://o123456.ingest.us.sentry.io/api/7891011/integration/otlp/v1/traces
OTEL_EXPORTER_OTLP_TRACES_HEADERS="x-sentry-auth=sentry sentry_key=your-public-key"
```

如果还想将错误一并转发到 Sentry，请参阅日志指南中的 [Sentry](logging.md#sentry) 一节。

<a name="sampling"></a>
### 采样

默认情况下，Laravel 会导出每一条追踪数据。在高并发的生产环境中，全量导出成本可能较高，因此可以配置采样器（Sampler）按比例保留：

```ini
OTEL_TRACES_SAMPLER=parentbased_traceidratio
OTEL_TRACES_SAMPLER_ARG=0.1
```

通过上述配置，Laravel 会保留由本服务发起的 10% 的链路追踪。当请求延续来自上游服务的现有链路时，Laravel 会遵循上游的采样决策，以确保整条链路不会被截断成两半。

`OTEL_TRACES_SAMPLER` 支持 `always_on`、`always_off`、`traceidratio`、`parentbased_always_on`（默认）、`parentbased_always_off` 以及 `parentbased_traceidratio`。

<a name="whats-traced"></a>
## 追踪范围

Laravel 遵循 OpenTelemetry 的语义约定为每个 Span 命名并附加属性：

| Span | 名称 |
| --- | --- |
| 除[健康检查路由](routing.md#the-health-route)外的每个 HTTP 请求 | 请求方法与路由，如 `GET /users/{user}`；非标准方法（如 `PURGE`）则显示为 `HTTP` |
| 除[常驻命令](console.md#long-running-commands)外的每条[控制台命令](console.md) | 命令名称，如 `reports:generate` |
| [队列任务](queues.md)的每次执行尝试 | 任务名称 |
| 每个[定时任务](scheduling.md) | 任务描述 |
| 每个[周期任务（Tick）](tasks.md#ticks) | 周期任务名称 |
| 通过 `task::background` 启动的每个[后台任务](tasks.md#managed-background-work) | `background` |
| [工作流运行](workflows.md#events)的每次推进 | `workflow` 加上工作流名称，如 `workflow users.onboard` |
| [工作流步骤](workflows.md#steps)的每次执行尝试 | `step` 加上步骤名称，如 `step charge card` |
| [外部 HTTP 请求](http-client.md)的每次尝试 | HTTP 方法，如 `GET`；非标准方法显示为 `HTTP` |
| 每次[数据库](database.md)查询 | SQL 操作与表名，如 `SELECT orders`；无具体表时仅显示操作名 |
| 每次开启、提交或回滚[数据库事务](database.md#transactions) | `BEGIN`、`COMMIT` 或 `ROLLBACK`；嵌套事务则为 `SAVEPOINT` 或 `RELEASE` |
| 每次[缓存](cache.md)操作 | 操作名称，如 `cache.get` |
| 每条 [Redis](redis.md) 命令或流水线 | 命令名称，如 `GET` 或 `PIPELINE` |
| 每次渲染并发送的[邮件](mail.md#tracing-and-logging) | `mail.render` 或 `mail.send` |
| 每次发送的[短信](sms.md) | `sms.send` |

当请求返回 `5xx` 状态、命令以错误退出，或者队列任务尝试、定时任务、周期任务、后台任务、工作流运行、工作流步骤、数据库查询、缓存操作、Redis 命令、外部请求、邮件发送或短信发送失败时，Laravel 会将该 Span 标记为失败。

如果是你自己的业务代码导致 Span 失败（例如处理器返回 `laravel::Error::msg("the payment gateway timed out")`），Span 会展示你的错误消息，方便你在追踪工具中直接看到失败原因。如果错误来自 Laravel 内部，Span 则只展示一段简短摘要，因为底层错误消息可能会引用用户敏感数据。例如，引用了无法转换字段值的 PostgreSQL 错误会显示 `database error 22P02`；被拒绝的外部请求会显示 `HTTP 404` 而不包含响应体；Resend 拒信会显示 `Resend rejected the email with HTTP 422` 而不附带 Resend 的消息；JSON 编解码失败会显示 `JSON error` 而不引用原始值。即使你的代码为 Laravel 的错误附加了上下文，Span 依然优先显示摘要。每个失败的 Span 还会记录 `error.type`（如 `22P02`、`404` 或 `timeout`），方便你在追踪工具中对故障进行分组聚合。同时，你的日志和错误上报仍会收到完整的错误信息。

Span 绝不会包含绑定的查询参数、Redis 命令参数、手机号码，或邮件地址、主题和正文。Laravel 会将查询 SQL 中的所有字面量替换为 `?`，因此 `where email = 'taylor@laravel.com'` 导出后会变成 `where email = ?`。外部请求的 URL 会保留查询字符串的参数名，但将其值替换为 `REDACTED`。

当 HTTP 客户端重试请求时，每次尝试都会生成独立的 Span，且每次重试都会记录 `http.request.resend_count`。如果一个请求先遇到 `503` 随后重试成功，追踪视图中就会显示为一个失败 Span 紧接着一个成功 Span。

> [!WARNING]
> Laravel 会原样导出请求路径（如 `/reset-password/8f2c...`）、缓存键以及你在 Span 内打印的日志消息。切勿将敏感密钥放入路径、缓存键或自定义日志消息中。

启用 OpenTelemetry 链路追踪后，JSON 日志行中还会自动包含当前活跃 Span 的 `trace_id` 和 `span_id`，以便日志工具直接跳转到对应的追踪链路。

<a name="your-own-spans"></a>
## 自定义 Span

Laravel 内置的 Span 能告诉你哪条 SQL 慢，但无法体现是你自己业务代码中的哪个函数触发了它。若要在追踪链路中看到你自己的函数，可以使用应用已经依赖的 [`tracing`](https://docs.rs/tracing) crate 为它们包裹自定义 Span。你的 Span 会成为当前活跃请求或命令 Span 的子节点，而内部执行的所有查询或外部请求则会成为你自定义 Span 的子节点。

`#[tracing::instrument]` 属性会将整个函数包裹在一个与函数同名的 Span 中。例如，下面这个函数用于为每周摘要邮件查询用户最受欢迎的文章：

```rust
use laravel::prelude::*;

use crate::models::{Post, User};

#[tracing::instrument(skip_all, fields(user.id = user.id))]
pub async fn popular_posts(user: &User) -> laravel::Result<Vec<Post>> {
    let posts = Post::query()
        .filter(Post::user_id.eq(user.id) & Post::votes.gt(100))
        .order_by(Post::votes.desc())
        .limit(5)
        .get()
        .await?;

    Ok(posts)
}
```

默认情况下，`#[tracing::instrument]` 会把函数的所有参数都记录为 Span 属性。传入 `skip_all` 可以避免将用户邮箱等敏感字段写入追踪数据，再通过 `fields(user.id = user.id)` 仅记录用户 ID。

如果只想把单个 Future 包裹在 Span 中而不是整个函数，请导入 `tracing::Instrument` 并调用 `.instrument(...)`：

```rust
use tracing::Instrument;

let posts = load_posts(&user)
    .instrument(tracing::info_span!("popular_posts", user.id = user.id))
    .await?;
```

Laravel 只导出 `debug` 及以上级别的 Span，因此 `trace_span!` 不会出现在导出的追踪数据中。在 Span 内以所配日志级别及以上级别记录的[日志消息](logging.md)，都会作为事件附加到该 Span 上。Laravel 自身的日志行仅附带 ID、数量、耗时和名称，错误日志行则与失败 Span 一样只展示错误摘要。`log` 邮件驱动和短信发送器的消息预览会留在本地日志中，其他库输出的日志（如 SQLx 打印的带参数值 SQL 语句行）也是如此。

使用 [`task::spawn`](tasks.md#spawned-tasks) 派生的后台任务会自动继承当前活跃 Span；而使用 `tokio::spawn` 派生的任务则不会继承，因此其中的查询会出现在独立的追踪链路中。

<a name="traces-across-services"></a>
## 跨服务链路追踪

当服务之间相互调用时，Laravel 会自动通过 W3C Trace Context 请求头传递追踪上下文。带有 `traceparent` 请求头的传入请求会延续上游链路，而每次[外部 HTTP 请求](http-client.md)都会发送 `traceparent` 请求头，使下游服务能够接入同一条追踪链路。

[队列任务](queues.md)同样会延续分发它的请求或命令的追踪链路，即使该任务是由另一台服务器上的队列处理器执行的也是如此。同样地，当[任务调度器](scheduling.md)运行定时控制台命令时，Laravel 会将该命令的 Span 挂在定时任务 Span 之下，使整个 `schedule:run` 呈现在同一条追踪链路中。由于 Laravel 还会通过 `TRACEPARENT` 和 `TRACESTATE` 环境变量传递追踪上下文，通过 `exec` 或 `shell` 启动且支持读取这些变量的外部程序也会自动接入同一条链路。

<a name="exporting-another-way"></a>
## 其他导出方式

`OTEL_*` 环境变量配置的是基于 HTTP 的 OTLP 导出器。如果你需要其他类型的导出器（例如厂商专用的 crate 或用于本地调试的标准输出导出器），可以自行构建 OpenTelemetry tracer provider。首先在 `Cargo.toml` 中添加与 Laravel 相同版本的 OpenTelemetry crate，以确保 provider 类型与 `tracer_provider` 期望的一致：

```toml
opentelemetry_sdk = "0.33"
opentelemetry-stdout = "0.33"
```

接着在 `src/app.rs` 的 `with_logging` 中通过 `tracer_provider` 注册它。例如，下面这个 provider 会在本地将每个 Span 打印到终端，方便你直接检查 Span 属性：

```rust
use laravel::prelude::*;
use opentelemetry_sdk::trace::SdkTracerProvider;

Application::configure()
    .with_logging(|logging, _| {
        let provider = SdkTracerProvider::builder()
            .with_batch_exporter(opentelemetry_stdout::SpanExporter::default())
            .build();

        logging.tracer_provider(provider);
    })
```

注册了自定义 provider 后，Laravel 会用它替代 `OTEL_*` 导出器，并在应用退出时干净地关闭它。由于 Laravel 是在 Tokio 运行时启动之前安装 provider 的，因此需要活跃 Tokio 运行时才能初始化的导出器（例如基于 gRPC 的 OTLP）将会触发 panic。
