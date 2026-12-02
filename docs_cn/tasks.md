# 并发与任务

- [简介](#introduction)
- [并发运行操作](#concurrent-operations)
    - [限制并发度](#limiting-concurrency)
- [时间限制与暂停](#time-limits-and-pauses)
- [后台工作](#managed-background-work)
- [派生任务](#spawned-tasks)
- [阻塞工作](#blocking-work)
- [定时滴答（Ticks）](#ticks)
    - [选择滴答运行的进程](#choosing-where-ticks-run)
    - [测试滴答](#testing-ticks)

<a name="introduction"></a>
## 简介

请求经常需要执行多个相互独立的操作，例如为仪表盘同时统计用户数和订单数。并发运行这些操作会使响应耗时仅取决于最慢的那条查询，而不是所有查询耗时的总和。而另一些工作（例如订单发货后通知 Webhook）则完全不需要延迟 HTTP 响应。

`laravel::task` 模块提供了用于并发运行和在后台运行工作的辅助工具。请优先使用这些工具而非 `tokio::spawn`：它们会将应用上下文和追踪（tracing）Span 传播到派生出的工作中，使 `resolve`、`config`、HTTP 客户端和日志记录都能继续按预期工作。

<a name="concurrent-operations"></a>
## 并发运行操作

要并发运行多个操作并等待它们全部完成，请使用 `task::try_join!`。它会按传入操作的顺序返回每个输出，或者在遇到第一个错误时短路返回。例如，下面这个仪表盘处理函数并行统计用户数和订单数：

```rust
use laravel::db;
use laravel::prelude::*;
use laravel::task;
use serde_json::json;

pub async fn show() -> laravel::Result<Json<serde_json::Value>> {
    let (users, orders) = task::try_join!(
        db::table("users").count(),
        db::table("orders").count(),
    )?;

    Ok(Json(json!({ "users": users, "orders": orders })))
}
```

传入 Future 时不要加 `.await`，因为宏会为你 await 它们。当操作不返回 `Result` 时，请改用 `task::join!`。

要让多个操作竞速并在第一个完成时立即继续，请使用 `task::select!`。它会执行胜出的分支，并丢弃其余的 Future 以取消它们。例如，下面这个处理函数同时查询两个汇率提供商，并返回最先响应的结果：

```rust
use laravel::http::client;
use laravel::task;

pub async fn rates() -> laravel::Result<String> {
    let response = task::select! {
        response = client::get("https://rates.example.com/latest") => response?,
        response = client::get("https://backup-rates.example.com/latest") => response?,
    };

    Ok(response.text().into_owned())
}
```

这些宏都是 Tokio 宏的重新导出。由于它们在当前任务内运行，这些操作可以借用处理函数中的局部变量。它们共享同一个线程并在等待 I/O 时交替执行，这非常适合数据库查询和 HTTP 请求。阻塞线程的代码也会拖慢其他操作，因此请将阻塞工作移至 [`spawn_blocking`](#blocking-work)。

<a name="limiting-concurrency"></a>
### 限制并发度

有时你有一批待处理的条目（例如获取用户账号下每个组织的 GitHub 资料），而上游 API 限制了同时发送的请求数。请将集合、同时运行的最大操作数以及一个异步闭包传给 `task::map`：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::task;
use serde_json::Value;

pub async fn index() -> laravel::Result<Json<Vec<Value>>> {
    let orgs = ["laravel", "rust-lang", "tokio-rs"];

    let profiles = task::map(orgs, 5, async |org| {
        client::get("https://api.github.com/orgs/{org}")
            .url_parameters([("org", org)])
            .await?
            .json::<Value>()
    })
    .await?;

    Ok(Json(profiles))
}
```

`task::map` 会按照输入条目的顺序返回结果，因此无论哪个请求先完成，`profiles[0]` 始终是 `laravel` 的资料。如果任意调用返回错误，`task::map` 会停止启动剩余条目，丢弃其他正在进行的 Future 以取消它们，并返回该错误。

<a name="time-limits-and-pauses"></a>
## 时间限制与暂停

发出的请求会一直等待远程服务响应，如果上游服务挂起，这可能会拖垮你的处理函数。要强制设置截止时间，请将持续时间和 Future 传给 `task::timeout`。由于操作自身的 `Result` 嵌套在超时的 `Result` 内部，请使用 `??` 解包两层：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::task;

pub async fn rates() -> laravel::Result<String> {
    let response = task::timeout(
        3.seconds(),
        client::get("https://rates.example.com/latest"),
    )
    .await??;

    Ok(response.text().into_owned())
}
```

如果操作未能按时完成，`timeout` 会取消它并返回 `task::TimedOut` 错误，Laravel 会将其渲染为 `504 Gateway Timeout` 响应。由于外层 `Result` 仅在超时时失败，你可以对其进行模式匹配以平滑降级，例如返回缓存的汇率：

```rust
use laravel::cache;
use laravel::http::client;
use laravel::prelude::*;
use laravel::task;

pub async fn rates() -> laravel::Result<String> {
    let request = client::get("https://rates.example.com/latest");

    match task::timeout(3.seconds(), request).await {
        Ok(response) => Ok(response?.text().into_owned()),
        Err(_) => Ok(cache::get::<String>("rates").await?.unwrap_or_default()),
    }
}
```

要在不阻塞线程的情况下暂停执行（例如在受速率限制的 API 调用之间），请 await `task::sleep`。任务休眠期间，其他请求会继续正常运行：

```rust
use laravel::prelude::*;
use laravel::task;

task::sleep(500.milliseconds()).await;
```

<a name="managed-background-work"></a>
## 后台工作

当用户不需要等待操作完成时，请使用 `task::background` 运行它。任务会立即启动，同时你的处理函数返回响应。例如，下面这个处理函数将订单标记为已发货，并在后台通知 Webhook：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::task;
use serde_json::json;

pub async fn ship(Params(id): Params<u64>) -> laravel::Result<Redirect> {
    // Mark the order as shipped...

    task::background(async move {
        client::post("https://example.com/webhooks/shipped")
            .json(json!({ "order_id": id }))
            .ensure_successful()
            .await?;

        Ok(())
    })?;

    Ok(Redirect::back())
}
```

Future 返回 `laravel::Result<()>`，Laravel 会像处理函数一样[报告](errors.md#reporting-errors)任何错误或 panic。请使用 `async move` 捕获拥有所有权的值（如 ID），并避免在任务内读取请求或 Session 会话，因为它的生命周期可能超过 HTTP 响应。`background` 本身仅在应用已开始关闭时才会返回错误，因此请使用 `?` 传播它。

在优雅关闭期间，服务器会等待正在进行的后台工作完成，最长等待 `SERVER_SHUTDOWN_TIMEOUT`。控制台命令也会在退出前等待后台工作，因此你同样可以在[命令](console.md#background-work)和[定时任务](scheduling.md)回调中使用 `task::background`。

> [!WARNING]
> 后台工作不能替代[队列](queues.md)。任务失败时不会重试，且如果进程意外退出，任何未完成的工作都会丢失。对于必须可靠成功的工作（如银行卡扣款或发送收据），请改用分发队列任务。

<a name="spawned-tasks"></a>
## 派生任务

有时你希望先启动一个操作，在此期间执行其他工作，然后在同一处理函数稍后收集其输出。`task::spawn` 会将 Future 作为独立任务启动（它可能在另一个工作线程上运行），并返回一个可 await 的句柄。与 `laravel::task` 中的其他辅助函数一样，它会将当前应用上下文和追踪 Span 传入新任务：

```rust
use laravel::db;
use laravel::prelude::*;
use laravel::task;
use serde_json::json;

pub async fn show() -> laravel::Result<Json<serde_json::Value>> {
    let orders = task::spawn(async { db::table("orders").count().await });

    let users = db::table("users").count().await?;
    let orders = orders.await??;

    Ok(Json(json!({ "users": users, "orders": orders })))
}
```

派生任务必须拥有其使用的所有数据，因此请使用 `async move` 捕获值。如果任务发生 panic，await 该句柄会失败；否则它会返回任务的输出。当该输出本身是 `Result` 时，`??` 会解包两层。派生任务的错误不会自动报告，因此请从处理函数中返回它们或直接[报告](errors.md#reporting-errors)它们。

丢弃句柄不会取消任务；它会在后台继续运行，但服务器关闭时不会等待它。对于优雅关闭应当等待的工作，请使用 [`task::background`](#managed-background-work)。

<a name="blocking-work"></a>
## 阻塞工作

CPU 密集型工作或同步库（例如图片缩放或构建大型导出文件）会一直阻塞其 OS 线程直到完成，从而延迟共享该线程的其他请求。请使用 `task::spawn_blocking` 卸载阻塞代码，它会在专用的阻塞线程池上运行闭包，同时保留你的应用上下文和追踪 Span：

```rust
use laravel::task;

pub async fn export() -> laravel::Result<String> {
    let csv = task::spawn_blocking(move || {
        // Build a large CSV report with a synchronous library...
        String::from("id,total\n1,100\n")
    })
    .await?;

    Ok(csv)
}
```

数据库查询和 HTTP 客户端请求本身已经是异步的，不需要使用 `spawn_blocking`。一旦阻塞闭包开始运行，就无法在中途取消它；将其句柄包装在 `task::timeout` 中会停止等待输出，但闭包本身仍会运行直到结束。

<a name="ticks"></a>
## 定时滴答（Ticks）

有时应用的每个进程都会维护内存中的状态，例如缓冲的浏览量计数，你希望定期将其刷新到数据库，而不是在每次请求时都写入。滴答（tick）会在每个服务器进程和每个队列工作进程内部按重复间隔运行一个异步回调。在 `src/app.rs` 中使用 `with_ticks` 注册滴答：

```rust
use laravel::prelude::*;

use crate::services::ViewCounts;

async fn flush_view_counts(counts: Inject<ViewCounts>) -> laravel::Result<()> {
    counts.flush().await
}

Application::configure()
    .with_ticks(|ticks, _| {
        ticks
            .every(10.seconds(), flush_view_counts)
            .name("flush-view-counts")
            .when(|host| host.is_server())
            .run_on_shutdown();
    })
```

滴答回调是一个返回 `()` 或 `laravel::Result<()>` 的异步函数或闭包，可以注入 `Inject<T>` [服务](container.md)和 `Section<T>` [配置节](configuration.md#your-own-config-sections)。每次滴答都在其自己的应用上下文中运行，其中 `resolve`、`config` 和 `once` 的工作方式与在请求中相同。Laravel 会报告滴答中的任何错误或 panic，并继续调度未来的滴答。[服务提供者](packages.md#service-providers)可以在 `register` 内通过 `app.ticks()` 注册滴答。

每次间隔都会在上一次滴答完成后才开始计时，因此滴答绝不会重叠。你可以使用以下方法配置滴答：

| 方法 | 效果 |
| --- | --- |
| `name("flush-view-counts")` | 为滴答命名，用于日志输出和[测试](#testing-ticks)。 |
| `immediately()` | 在进程启动时立即运行第一次滴答，而不是先等待一个间隔。 |
| `jitter(2.seconds())` | 最多按给定持续时间随机化每次等待，使同时启动的进程不会步调一致地触发滴答。 |
| `run_on_shutdown()` | 在关闭期间、正在进行的请求或任务完成后最后运行一次滴答，刷新剩余的缓冲状态。 |
| `when(\|host\| host.is_server())` | 仅在闭包接受的进程中运行滴答。 |

滴答在 HTTP 服务器（`serve`）以及每个[队列工作进程](queues.md#running-the-worker)（`queue:work`）中运行。其他控制台命令、调度器和测试不会自动运行它们。

<a name="choosing-where-ticks-run"></a>
### 选择滴答运行的进程

某些滴答仅适用于特定类型的进程。例如，如果只有 HTTP 请求会递增缓冲的浏览量计数，队列工作进程就没有需要刷新的内容。向 `when` 传入一个闭包以检查当前的 `Host`，并在该滴答应当运行时返回 `true`（Laravel 会在每次滴答前求值该闭包，因此你也可以检查配置值）：

```rust
use laravel::foundation::Host;
use laravel::prelude::*;

Application::configure()
    .with_ticks(|ticks, _| {
        ticks
            .every(10.seconds(), flush_view_counts)
            .when(|host| host.is_server());

        ticks
            .every(10.seconds(), flush_job_metrics)
            .when(|host| host.is_worker());

        ticks
            .every(10.seconds(), flush_priority_metrics)
            .when(|host| match host {
                Host::Worker { queues, .. } => queues.iter().any(|queue| queue == "high"),
                _ => false,
            });
    })
```

`Host::Server` 代表 HTTP 服务器，而 `Host::Worker` 代表队列工作进程并携带其处理的连接和队列名称。要在你自己的[长时运行控制台命令](console.md#long-running-commands)中运行滴答，请在 `#[command]` 上添加 `with_ticks`（例如 `#[command("feeds:watch", long_running, with_ticks)]`），这会将宿主设为包含该命令名称的 `Host::Command`。

你也可以在应用中的任意位置（例如任务或服务内部）调用 `foundation::host()` 来检查当前进程宿主。在一次性控制台命令和测试中，它会返回 `None`：

```rust
use laravel::foundation;

if foundation::host().is_some_and(|host| host.is_worker()) {
    // Running in a queue worker...
}
```

> [!NOTE]
> 每个服务器进程和队列工作进程都会独立运行与其匹配的滴答。对于应当在整个集群中只运行一次或在每天特定时间运行的工作，请改用[任务调度](scheduling.md)。

<a name="testing-ticks"></a>
### 测试滴答

测试不会按定时器运行滴答。要在测试中执行命名滴答，请调用 `app.tick`（它会直接调用滴答而不求值其 `when` 闭包）并对其效果进行断言：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn flushing_saves_view_counts(app: Application) -> laravel::Result<()> {
    app.tick("flush-view-counts").await?;

    // Assert on what the tick saved...

    Ok(())
}
```
