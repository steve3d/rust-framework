# 队列

- [简介](#introduction)
    - [连接与队列](#connections-and-queues)
- [配置](#configuration)
    - [驱动](#drivers)
    - [jobs 表](#the-jobs-table)
    - [Redis](#redis)
    - [Amazon SQS](#amazon-sqs)
    - [Laravel Cloud](#laravel-cloud)
    - [定义自己的连接](#defining-your-own-connections)
- [创建任务](#creating-jobs)
    - [任务中的模型](#models-in-jobs)
    - [任务名称](#job-names)
- [分发任务](#dispatching-jobs)
    - [连接、队列与延迟](#connections-queues-and-delays)
    - [数据库事务](#database-transactions)
    - [同步分发](#synchronous-dispatching)
    - [批量分发任务](#dispatching-jobs-in-bulk)
    - [防抖任务](#debounced-jobs)
- [重试与超时](#job-options)
    - [限制错误次数](#limiting-errors)
- [在任务内部](#inside-a-job)
    - [释放、删除与失败](#releasing-deleting-and-failing)
    - [处理失败](#handling-failures)
- [任务中间件](#job-middleware)
    - [定义中间件](#defining-middleware)
    - [为任务分配中间件](#assigning-middleware-to-jobs)
- [任务链](#job-chains)
    - [向链中添加任务](#adding-jobs-to-the-chain)
    - [任务链失败](#chain-failures)
- [任务批处理](#job-batches)
    - [批处理表](#the-batches-tables)
    - [批处理回调](#batch-callbacks)
    - [任务链与批处理](#chains-and-batches)
    - [添加任务与取消批处理](#adding-jobs-and-cancelling-batches)
    - [检查批处理](#inspecting-batches)
    - [批处理失败](#batch-failures)
    - [清理批处理](#pruning-batches)
- [运行工作进程](#running-the-worker)
    - [工作进程选项](#worker-options)
    - [工作进程并发度](#worker-concurrency)
    - [在生产环境中运行工作进程](#running-workers-in-production)
    - [在 Laravel Cloud 上运行工作进程](#laravel-cloud-workers)
    - [重启工作进程](#restarting-workers)
    - [暂停队列](#pausing-queues)
    - [统计任务数量](#counting-jobs)
- [失败的任务](#failed-jobs)
- [事件](#events)
- [编写驱动](#writing-a-driver)
- [测试](#testing)
    - [模拟队列](#faking-the-queue)
    - [测试单个任务](#testing-a-job)
    - [测试任务链](#testing-chains)
    - [测试批处理](#testing-batches)

<a name="introduction"></a>
## 简介

在构建 Web 应用时，你可能有一些耗时过长、不适合让用户等待的工作，例如转码上传的播客音频或批量发送邮件。队列（Queues）允许你将这些工作推迟为任务（Job），使应用立即响应，同时由单独的队列工作进程在后台处理它们。

Laravel 跨越数据库、Redis、Amazon SQS 以及 Laravel Cloud 托管队列提供了一套统一的队列 API。每个任务都是一个带有异步 `handle` 方法的结构体，当工作进程通过 `laravel queue:work` 拉取到它时就会运行该方法。

对于不需要在重启后保留的轻量级工作，[`task::background`](tasks.md#managed-background-work) 可以在当前进程中运行而无需队列。要将事件监听器加入队列，请使用[队列监听器](events.md#queued-listeners)。

<a name="connections-and-queues"></a>
### 连接与队列

在分发任务之前，了解连接（connection）和队列（queue）的区别非常重要。连接是保存任务的后端存储，例如数据库或 Redis 服务器。队列是某个连接上的命名任务列表，一个连接可以拥有任意数量的队列。

当你分发任务而未指定队列时，它会被推送到连接的 `default` 队列。使用独立的队列可以让你划分工作优先级。例如，你可以将紧急任务推送到 `high` 队列，并指示工作进程优先处理它们：

```shell
laravel queue:work --queue=high,default
```

<a name="configuration"></a>
## 配置

默认情况下，Laravel 使用 `database` 队列连接，并将队列任务存储在默认数据库连接上的 `jobs` 表中。你可以通过环境变量选择不同的连接或自定义默认设置：

| 变量 | 设置项 | 默认值 |
| --- | --- | --- |
| `QUEUE_CONNECTION` | 默认连接 | `database` |
| `DB_QUEUE_CONNECTION`, `DB_QUEUE_TABLE`, `DB_QUEUE` | `database` 连接所使用的数据库连接、表名和默认队列 | 默认数据库连接、`jobs` 和 `default` |
| `REDIS_QUEUE_CONNECTION`, `REDIS_QUEUE` | `redis` 连接所使用的 Redis 连接和默认队列 | `default` 和 `default` |
| `DB_QUEUE_FAILED_CONNECTION`, `DB_QUEUE_FAILED_TABLE` | [失败任务](#failed-jobs)的存储位置 | 默认数据库连接和 `failed_jobs` |

[Amazon SQS](#amazon-sqs) 和 [Laravel Cloud](#laravel-cloud) 连接拥有各自独立的环境变量。

<a name="drivers"></a>
### 驱动

Laravel 内置了多种队列驱动：

| 驱动 | 行为 |
| --- | --- |
| `database` | 将任务存储在某个[数据库连接](database.md)上的[数据表](#the-jobs-table)中 |
| `redis` | 将任务存储在 [Redis](#redis) 中。需要启用 `redis` 特性 |
| `sqs` | 将任务推送到 [Amazon SQS](#amazon-sqs) 队列。需要启用 `sqs` 特性 |
| `cloud` | 将任务推送到 [Laravel Cloud 托管队列](#laravel-cloud)。需要启用 `sqs` 特性 |
| `sync` | 在当前进程中立即运行每个任务，并在分发时返回任何错误 |
| `discard` | 丢弃已分发的任务而不运行它们 |

`sync` 驱动在本地开发且不想启动单独工作进程时非常有用，Laravel 在测试中也默认使用它。要完全禁用队列工作，请设置 `QUEUE_CONNECTION=discard`。

<a name="the-jobs-table"></a>
### jobs 表

`database` 驱动将队列任务存储在 `jobs` 表中，并将永久[失败的任务](#failed-jobs)移至 `failed_jobs` 表，以便你日后检查和重试。新建应用会在其 `create_jobs_table` 迁移中创建这两张表以及[任务批处理](#job-batches)表，其中仅包含 `queue::tables!` 宏：

```rust
// database/migrations/0001_01_01_000002_create_jobs_table.rs
laravel::queue::tables!();
```

在分发任务前请先运行迁移：

```shell
laravel migrate
```

如果你自定义了 `DB_QUEUE_TABLE` 或 `DB_QUEUE_FAILED_TABLE`，请将该宏替换为其展开后的迁移代码并修改对应的表名：

```rust
// database/migrations/0001_01_01_000002_create_jobs_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("jobs", |table| {
            table.id();
            table.string("queue").index();
            table.long_text("payload");
            table.integer("attempts").default(0);
            table.timestamp("reserved_at").nullable();
            table.timestamp("available_at");
            table.timestamp("created_at");
        })
        .await?;

    tx.schema()
        .create("failed_jobs", |table| {
            table.id();
            table.string("job_id").length(36).unique();
            table.string("connection");
            table.string("queue");
            table.long_text("payload");
            table.long_text("error");
            table.timestamp("failed_at");

            table.index(["connection", "queue", "failed_at"]);
        })
        .await?;

    tx.schema()
        .create("job_batches", |table| {
            table.string("id").length(36).primary();
            table.string("name").nullable();
            table.integer("total_jobs");
            table.integer("pending_jobs");
            table.integer("failed_jobs");
            table.long_text("options");
            table.timestamp("created_at");
            table.timestamp("cancelled_at").nullable();
            table.timestamp("finished_at").nullable();
        })
        .await?;

    tx.schema()
        .create("job_batch_jobs", |table| {
            table.string("batch_id").length(36);
            table.string("job_id").length(36);
            table.string("status").length(16);

            table.primary(["batch_id", "job_id"]);
        })
        .await
}
```

无论使用哪种队列驱动，永久失败的任务都会写入 `failed_jobs`，但 [Laravel Cloud](#laravel-cloud) 除外——在那里，托管队列会将失败任务存储在 Laravel Cloud 控制面板中，供你直接在控制面板里检查、重试或删除。如果你希望丢弃失败任务而不是存储它们，请在[队列配置](#defining-your-own-connections)中将 `queue.failed` 设为 `FailedJobs::Discard`：

```rust
use laravel::config::queue::FailedJobs;

queue.failed = FailedJobs::Discard;
```

<a name="redis"></a>
### Redis

要在 Redis 中存储队列任务，请在 `Cargo.toml` 中启用 Laravel 的 `redis` 特性，配置 [Redis 连接](redis.md)，并设置 `QUEUE_CONNECTION=redis`：

```toml
laravel-rust = { version = "0.1", features = ["database-postgres", "redis"] }
```

请将队列任务存储在与[缓存](cache.md)不同的 Redis 数据库中，因为清空缓存会清除该数据库中的所有键。默认情况下，`default` Redis 连接使用数据库 0，`cache` 连接使用数据库 1。如果你的 `REDIS_URL` 指定了数据库编号，两个连接会共享它，因此你应当为队列配置专用的 Redis 连接。由于 Laravel 不为队列键添加前缀，不同的应用应使用各自的 Redis 服务器。

<a name="blocking"></a>
#### 阻塞拉取

默认情况下，空闲的工作进程在没有可用任务时会休眠 `--sleep` 秒然后再轮询。配置 `block_for` 后，工作进程会改为在 Redis 上最多阻塞等待该时长，并在有任务推入的瞬间立即认领它。在[队列配置](#defining-your-own-connections)中配置 `block_for`：

```rust
use laravel::config::queue::RedisQueue;

queue.add_connection("redis", RedisQueue::from_env(env).block_for(5.seconds()));
```

Redis Cluster 不支持 `block_for`。

<a name="amazon-sqs"></a>
### Amazon SQS

要使用 [Amazon SQS](https://aws.amazon.com/sqs/) 作为队列，请在 `Cargo.toml` 中启用 Laravel 的 `sqs` 特性并设置 `QUEUE_CONNECTION=sqs`：

```toml
laravel-rust = { version = "0.1", features = ["database-postgres", "sqs"] }
```

你可以使用以下环境变量配置 `sqs` 连接：

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `AWS_DEFAULT_REGION` | AWS 区域 | 由 AWS SDK 解析的区域，例如 `AWS_REGION` |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | AWS 凭据 | 由 AWS SDK 解析的凭据，例如容器的 IAM 角色 |
| `SQS_PREFIX` | 队列的基础 URL，例如 `https://sqs.us-east-1.amazonaws.com/123456789012` | 按名称查找每个队列的 URL |
| `SQS_SUFFIX` | 追加到每个队列名称后的后缀，例如 `-production` | 无 |
| `SQS_QUEUE` | 连接的默认队列 | `default` |
| `AWS_ENDPOINT_URL_SQS` | 自定义 SQS 端点，例如本地模拟器 | 该区域的 AWS 端点 |
| `SQS_OVERFLOW_ENABLED`, `SQS_OVERFLOW_STORE` | 将超出 SQS 限制的载荷存储在缓存存储中 | 关闭，开启时使用默认缓存存储 |

每个队列名称都直接映射到 SQS 队列。结合上述前缀和后缀，`emails` 队列会解析为 `https://sqs.us-east-1.amazonaws.com/123456789012/emails-production`。由于 Laravel 不会自动创建 SQS 队列，请先在 AWS 中创建它们。要启用长轮询以便空闲工作进程高效等待新任务，请在 AWS 中将每个队列的接收消息等待时间配置为最多 20 秒。

你可以分发延迟超过 SQS 15 分钟限制的任务；Laravel 会暂存它们直到到期。由于来自 SQS 的失败任务会写入 [`failed_jobs` 表](#the-jobs-table)，除非你丢弃失败任务，否则 `sqs` 驱动需要启用某个数据库特性。

<a name="fifo-queues"></a>
#### FIFO 队列

任何以 `.fifo` 结尾的队列名称都会被视为 SQS FIFO 队列，按分发顺序逐个处理每个消息组内的任务。当设置了 `SQS_SUFFIX` 时，Laravel 会将其插入到 `.fifo` 之前，因此 `orders.fifo` 会变为 `orders-production.fifo`。使用 `on_group` 分配消息组；未指定消息组而分发的任务会共享同一个组：

```rust
use laravel::prelude::*;

pub async fn ship(Params(order_id): Params<i64>) -> laravel::Result<Redirect> {
    let order = Order::find_or_fail(order_id).await?;

    ShipOrder { order_id }
        .dispatch()
        .on_queue("orders.fifo")
        .on_group(format!("customer-{}", order.customer_id))
        .await?;

    Ok(Redirect::back())
}
```

SQS FIFO 队列会丢弃去重 ID 与过去五分钟内分发的另一任务相匹配的任何任务。默认情况下，Laravel 会为每次分发生成唯一 ID，使重复分发各自独立运行。若要改为对任务去重，请传入你自己的 `deduplication_id`：

```rust
ShipOrder { order_id }
    .dispatch()
    .on_queue("orders.fifo")
    .deduplication_id(format!("ship-order-{order_id}"))
    .await?;
```

SQS FIFO 队列不支持单条消息延迟，因此请将延迟任务分发到标准队列。

<a name="large-payloads"></a>
#### 大载荷

SQS 消息限制为 1 MiB，分发更大的任务会返回错误。要支持更大的载荷，请设置 `SQS_OVERFLOW_ENABLED=true`。超限载荷随后会存储在你的[缓存](cache.md)存储中，而 SQS 消息仅携带缓存键。设置 `SQS_OVERFLOW_STORE` 可选择特定存储，省略则使用默认存储。请务必使用 `database` 或 `redis` 等共享缓存存储，以便所有工作进程都能读取载荷。

<a name="laravel-cloud"></a>
### Laravel Cloud

在 [Laravel Cloud](https://cloud.laravel.com) 上，托管队列提供完全托管、自动扩缩容的队列基础设施，无需任何 AWS 配置。由于托管队列会自动扩缩以吸收突发的任务峰值，你无需自行配置 SQS 队列、管理 IAM 凭据或规划队列服务器规模。启用了托管队列的应用会自动获得预配置的 `cloud` 连接；只需启用 `sqs` 特性并设置 `QUEUE_CONNECTION=cloud` 即可将其用作默认连接。

托管队列底层基于 SQS，因此支持所有 [`sqs` 驱动](#amazon-sqs)特性，包括 [FIFO 队列](#fifo-queues)和[大载荷](#large-payloads)。你可以在 Laravel Cloud 的队列设置中或通过 `CLOUD_QUEUE_OVERFLOW_ENABLED` 和 `CLOUD_QUEUE_OVERFLOW_STORE` 启用载荷溢出。Laravel Cloud 控制面板会跟踪每个任务的进度并存储永久失败的任务（而不会写入你的 `failed_jobs` 表），让你可以直接在控制面板中检查、重试或删除失败任务。

<a name="defining-your-own-connections"></a>
### 定义自己的连接

当你需要额外连接时（例如将任务存储在 `reporting` 数据库连接的 `report_jobs` 表中的 `reports` 连接），请创建一个 `src/config/queue.rs` [配置文件](configuration.md#config-files)。从 `Queue::from_env` 开始以继承默认连接，然后添加你自己的连接。多个连接可以共享同一个驱动但使用不同配置：

```rust
// src/config/queue.rs
use laravel::config::queue::{DatabaseQueue, Queue};
use laravel::config::{self, Env};

#[config::section]
fn queue(env: &Env) -> Queue {
    let mut queue = Queue::from_env(env);

    queue.add_connection(
        "reports",
        DatabaseQueue::new()
            .connection("reporting")
            .table("report_jobs")
            .queue("reports"),
    );

    queue
}
```

然后在 `src/config/mod.rs` 中添加该文件：

```rust
mod queue;
```

之后你就可以按名称向该连接分发任务，如[连接、队列与延迟](#connections-queues-and-delays)所示。

<a name="creating-jobs"></a>
## 创建任务

任务是一个派生了 `Queueable` 的结构体，并配有一个包含其 `handle` 方法的 `#[job]` `impl` 块。你可以将任务放在任意模块中（如 `src/jobs/`）；Laravel 会自动发现它们，无需手动注册。

例如，考虑一个播客发布应用，它在发布前处理每集上传的音频。下面这个任务接收播客 ID，并在运行时加载 `Podcast` 模型：

```rust
// src/jobs/process_podcast.rs
use laravel::queue::{Queueable, job};

use crate::models::Podcast;

#[derive(Queueable)]
pub struct ProcessPodcast {
    pub podcast_id: i64,
}

#[job]
impl ProcessPodcast {
    async fn handle(self) -> laravel::Result<()> {
        let podcast = Podcast::find_or_fail(self.podcast_id).await?;

        // Process the uploaded podcast...

        Ok(())
    }
}
```

由于队列任务在工作进程执行前会被序列化存储，因此任务应当携带普通数据或[模型](#models-in-jobs)，而不要携带数据库连接或打开的文件句柄。

`handle` 消费 `self` 并返回 `()` 或 `laravel::Result<()>`。除 `self` 之外，它还可以按任意顺序接收通过 `Inject<T>` 注入的[服务](container.md)、通过 `Section<T>` 注入的[配置节](configuration.md#your-own-config-sections)以及当前的 [`&Attempt`](#inside-a-job)：

```rust
use laravel::container::Inject;
use laravel::queue::job;

use crate::models::Podcast;
use crate::services::AudioProcessor;

#[job]
impl ProcessPodcast {
    async fn handle(self, processor: Inject<AudioProcessor>) -> laravel::Result<()> {
        let podcast = Podcast::find_or_fail(self.podcast_id).await?;

        processor.process(&podcast).await?;

        Ok(())
    }
}
```

每个任务都在全新的[应用上下文](context.md)中执行，因此 `config`、`resolve`、URL 生成和 `once` 等辅助函数均可正常工作，但没有 HTTP 请求或 Session 会话。Laravel 会将分发时存在的任何[上下文值](context.md#adding-to-the-context)（例如当前租户）传播到任务的执行上下文中。

<a name="models-in-jobs"></a>
### 任务中的模型

与其存储 ID 并自行加载记录，任务可以直接将模型作为字段存储。分发时，Laravel 仅序列化每个模型的主键。在 `handle` 运行之前，工作进程会从数据库重新加载该模型，使你的任务始终使用最新数据：

```rust
// src/jobs/process_podcast.rs
use laravel::queue::{Queueable, job};

use crate::models::Podcast;

#[derive(Queueable)]
pub struct ProcessPodcast {
    pub podcast: Podcast,
}

#[job]
impl ProcessPodcast {
    async fn handle(self) -> laravel::Result<()> {
        // Process self.podcast...

        Ok(())
    }
}
```

分发时直接传入模型即可，如 `ProcessPodcast { podcast }.dispatch().await?`。`Option<Podcast>` 和 `Vec<Podcast>` 字段同样只存储主键并在任务运行时重新加载模型。关联关系不会被序列化，因此请在 `handle` 中加载所需的任何关联，例如 `self.podcast.load(Podcast::episodes).await?`。

如果任务运行时某条模型记录已不存在，工作进程会直接删除该任务而不运行它。例如，作者已经删除的播客无需再处理，重试该任务也不可能让记录恢复。工作进程会以 `info` 级别记录按此方式删除的每个任务，指明缺失的模型及其主键，且该任务的 [`JobProcessed`](#events) 事件会报告 `MissingModels` 结果。对于 `Vec<Podcast>` 字段，工作进程会剔除已删除的记录，并用其余模型运行任务。

当被删除的任务属于某个[任务链](#job-chains)时，链中的其余任务不会运行，且[任务链的 `catch` 回调](#chain-failures)也不会被调用，因为没有任务失败。在[批处理](#job-batches)中，该任务及链中的其余任务会计为已跳过，因此批处理仍可完成并运行其 `then` 回调。

如果已删除的记录意味着发生了异常情况（例如支付任务的发票绝不应消失，或者任务链必须在 `catch` 中回滚先前步骤），请添加 `fail_when_missing_models`，改为以 `MissingModels` 错误永久失败该任务：

```rust
#[job(fail_when_missing_models)]
impl ChargeInvoice {
    // ...
}
```

即使使用了 `fail_when_missing_models`，失败任务的 `failed` 钩子也不会运行，因为工作进程无法加载任务的模型以传递给它。

<a name="job-names"></a>
### 任务名称

Laravel 会在队列载荷中记录每个任务的名称，并在工作进程执行时按该名称解析任务类型。默认情况下，名称是类型的模块路径，例如 `app::jobs::ProcessPodcast`。如果你重命名或移动了结构体，队列中已有的任务将无法解析。为了在重构期间保持任务标识符稳定，请分配一个显式名称：

```rust
#[job(name = "podcasts.process")]
impl ProcessPodcast {
    // ...
}
```

队列中已有的任务仍保留其序列化时的字段。添加新字段时，请使用 `#[serde(default)]` 注解，以便之前入队的任务仍能反序列化。重命名字段时，请使用 `#[serde(alias = "...")]` 保留旧名称：

```rust
#[derive(Queueable)]
pub struct TranscribeEpisode {
    #[serde(alias = "podcast_id")]
    pub episode_id: i64,
    #[serde(default)]
    pub include_timestamps: bool,
}
```

如果向任务结构体添加新的模型字段并使用了 `#[serde(default)]`，请将其包装在 `Option` 或 `Vec` 中，因为模型本身没有默认值。

<a name="dispatching-jobs"></a>
## 分发任务

定义任务后，调用由 `#[job]` 生成的 `dispatch` 方法并 await 它即可分发任务。默认情况下，await 会将任务推送到默认队列连接。下面这个处理函数创建播客并将其加入后台处理队列：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::jobs::ProcessPodcast;

#[laravel::input]
#[validate(anyone)]
pub struct NewPodcast {
    #[validate(required, max_length(255))]
    title: String,
}

pub async fn store(Valid(form): Valid<NewPodcast>) -> laravel::Result<Redirect> {
    let podcast = create!(Podcast { title: &form.title }).await?;

    ProcessPodcast { podcast }.dispatch().await?;

    Ok(Redirect::to("/podcasts"))
}
```

await `dispatch` 会返回任务的 `JobId`，与 `attempt.id()` 和[失败任务](#failed-jobs)命令暴露的 ID 一致。你可以从路由处理函数、控制台命令、定时任务、事件监听器或其他任务中分发任务。

<a name="connections-queues-and-delays"></a>
### 连接、队列与延迟

在 await 分发之前，你可以指定连接、选择队列或延迟任务何时可用：

```rust
ProcessPodcast { podcast }
    .dispatch()
    .on_connection("redis")
    .on_queue("podcasts")
    .delay(10.minutes())
    .await?;
```

`delay` 接受时间跨度、`Timestamp` 或 `ZonedDateTime`。`sync` 连接会忽略延迟并立即运行任务。

要将某个任务的每次分发默认路由到特定队列，请在任务本身上设置 [`queue` 选项](#job-options)，例如 `#[job(queue = "podcasts")]`。分发时调用 `on_queue` 会覆盖该默认值。

<a name="database-transactions"></a>
### 数据库事务

当你在[数据库事务](database.md#transactions)内部启动分发任务时，Laravel 会等到事务提交后才将任务推送到队列，如果事务回滚则会将其丢弃。这确保了工作进程绝不会在数据库记录可见之前尝试处理任务：

```rust
use laravel::db;
use laravel::model::create;

db::transaction(async |_tx| {
    let podcast = create!(Podcast { title: &form.title }).await?;

    ProcessPodcast { podcast }.dispatch().await?;

    Ok(())
})
.await?;
```

在事务内部，`dispatch` 会立即返回 `JobId`，并在事务提交后推送任务。如果提交后推送到队列失败，`db::transaction` 会返回该错误，而数据库更改仍保持已提交状态，如[提交后工作](database.md#after-commit-work-from-business-logic)中所述。在这种情况下，请重试分发任务，而不要重新运行事务。

在事务内部触发的[事件](events.md#database-transactions)同样会等到事务提交后才运行。

<a name="synchronous-dispatching"></a>
### 同步分发

如果你想在当前进程中立即执行任务而不是将其推送到队列，请调用 `dispatch_sync`：

```rust
ProcessPodcast { podcast }.dispatch_sync().await?;
```

任务会走完其正常的生命周期，`dispatch_sync` 会返回 `handle` 产生的任何错误。与 `dispatch` 不同，即使在打开的数据库事务内部，它也会立即执行，因此任务可以看到该事务中尚未提交的写入。

<a name="dispatching-jobs-in-bulk"></a>
### 批量分发任务

要一次入队多个任务，请将它们传给 `queue::bulk`。Laravel 会以尽可能少的后端请求发送它们，而不是逐个推送每个任务：

```rust
use laravel::queue;

let subscriber_ids = Subscriber::query()
    .filter(Subscriber::podcast_id.eq(podcast.id))
    .pluck(Subscriber::id)
    .await?;

let jobs = subscriber_ids.into_iter().map(|subscriber_id| NotifySubscriber {
    podcast_id: podcast.id,
    subscriber_id,
});

queue::bulk(jobs).on_queue("notifications").await?;
```

`queue::bulk` 接受单个任务、同类型任务的迭代器或不同类型任务的元组，并按顺序返回它们的 `JobId`。如果中途推送失败，批次中较早的任务可能已经入队。如果你需要统一跟踪一组任务或在它们全部完成后运行回调，请改用[任务批处理](#job-batches)。

<a name="debounced-jobs"></a>
### 防抖任务

当某个任务可能在短时间内连续重复分发时，你可能只希望最后一次分发执行。例如，如果文章在几秒内被编辑了三次，其搜索索引只需要更新一次。在 `#[job]` 上配置 `debounce_for` 并实现 `debounce_id`，以对应当相互取代的分发进行分组：

```rust
use laravel::prelude::*;
use laravel::queue::{Queueable, job};

#[derive(Queueable)]
pub struct UpdateSearchIndex {
    pub post_id: i64,
}

#[job(debounce_for = 30.seconds())]
impl UpdateSearchIndex {
    fn debounce_id(&self) -> i64 {
        self.post_id
    }

    async fn handle(self) -> laravel::Result<()> {
        // Update the post's search index...

        Ok(())
    }
}
```

每次分发会等待 30 秒才具备运行资格。轮到它运行时，如果同一篇文章仍有更新的分发处于待处理状态，工作进程就会丢弃旧的这次。`debounce_id` 可以返回任何实现了 `Display` 的类型；省略它会导致该任务类型的每次分发都取代先前的分发。

如果编辑持续不断到达，每次分发都会无限期重置窗口。要限制总延迟时间，请设置 `max_wait`。一旦最早的待处理分发达到该时长，下一次分发就会立即运行：

```rust
#[job(debounce_for = 30.seconds(), max_wait = 2.minutes())]
```

Laravel 在你的默认[缓存](cache.md)存储中跟踪防抖状态，因此请务必使用 `database` 或 `redis` 等共享存储。由于 `sync` 连接会立即执行任务，它不会对分发进行防抖。

<a name="job-options"></a>
## 重试与超时

默认情况下，返回错误或发生 panic 的任务只会尝试一次且不会重试。你可以在 `#[job]` 上配置重试次数、退避延迟和执行超时：

```rust
use laravel::prelude::*;
use laravel::queue::job;

#[job(
    queue = "podcasts",
    tries = 3,
    backoff = [10.seconds(), 1.minutes()],
    timeout = 2.minutes(),
)]
impl ProcessPodcast {
    // ...
}
```

使用这些选项后，失败的任务会在第二次尝试前等待 10 秒，在第三次尝试前等待 1 分钟，然后永久失败。当 `backoff` 为列表时，每个条目设置对应重试前的等待时间，最后一个持续时间会用于后续所有重试。

| 选项 | 说明 | 默认值 |
| --- | --- | --- |
| `queue = "podcasts"` | 分发时未指定 `on_queue` 时的默认队列 | 连接的默认队列 |
| `tries = 3` | 最大尝试次数（包括释放重入队） | `1` |
| `backoff = 30.seconds()` | 重试前的等待时间，或如 `[10.seconds(), 1.minutes()]` 的列表 | 无延迟 |
| `timeout = 2.minutes()` | 单次尝试的最长持续时间 | 60 秒 |
| `retry_for = 1.hours()` | 分发后任务可重试的时间窗口，替代 `tries` | 无限制 |
| `max_errors = 3` | [停止重试](#limiting-errors)前的最大失败次数 | 由 `tries` 控制 |
| `debounce_for`, `max_wait` | [防抖任务](#debounced-jobs)的去重窗口 | 不防抖 |
| `name = "podcasts.process"` | 存储在队列载荷中的稳定[任务名称](#job-names) | 类型的路径 |
| `fail_when_missing_models` | 当[模型行缺失](#models-in-jobs)时使任务失败 | 删除任务 |

任务选项附加在任务类型上，因此更新它们后，一旦部署新代码，对队列中已存在的任务也会生效。

当任务超过其 `timeout` 时，工作进程会在其下一个 `.await` 点取消它，并以 `JobTimedOut` 错误使该次尝试失败。由于 Rust Future 只能在 `.await` 点被取消，请将 CPU 密集型或阻塞工作移至 [`task::spawn_blocking`](tasks.md#blocking-work)。

当某次尝试失败且任务将会重试时，工作进程会将错误记录为警告。一旦任务永久失败，工作进程会将其记录在[失败任务表](#failed-jobs)中，调用其 [`failed` 钩子](#handling-failures)，并通过你的[错误处理器](errors.md#reporting-errors)报告该错误。带有 `retry_for` 的任务一旦其窗口在下一次尝试前结束就会永久失败，且失败任务会保留该次尝试的错误。

<a name="limiting-errors"></a>
### 限制错误次数

反复[释放自身](#releasing-deleting-and-failing)的任务（例如等待外部速率限制的任务）可能需要多次尝试，但在发生意外错误时仍应快速失败。将 `retry_for` 与 `max_errors` 配对使用，使任务可以在时间窗口内持续释放重入队，同时在达到指定错误次数后永久失败：

```rust
#[job(retry_for = 1.hours(), max_errors = 3)]
impl SyncContacts {
    // ...
}
```

工作进程在你的默认[缓存](cache.md)存储中跟踪错误计数，因此请使用 `database` 或 `redis` 等共享存储。

<a name="inside-a-job"></a>
## 在任务内部

任务的 `handle` 方法可以接收 `&Attempt` 来检查当前执行状态。`number()` 返回从 1 开始的尝试次数，`id()` 返回任务的 `JobId`：

```rust
use laravel::queue::{Attempt, job};

#[job(tries = 3)]
impl ProcessPodcast {
    async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
        tracing::info!(id = %attempt.id(), run = attempt.number(), "processing podcast");

        // ...

        Ok(())
    }
}
```

你还可以使用 `name()`、`connection()` 和 `queue()` 检查当前任务的元数据。

<a name="releasing-deleting-and-failing"></a>
### 释放、删除与失败

`Attempt` 还允许任务控制自身的生命周期。例如，下面这个任务在播客已归档时删除自身，并在音频上传仍在进行时将自身释放回队列：

```rust
use laravel::prelude::*;
use laravel::queue::{Attempt, job};

#[job(retry_for = 1.hours())]
impl ProcessPodcast {
    async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
        if self.podcast.archived {
            attempt.delete();
            return Ok(());
        }

        if !self.podcast.uploaded {
            attempt.release(30.seconds());
            return Ok(());
        }

        // Process the uploaded podcast...

        Ok(())
    }
}
```

- `release(delay)` 将任务推回队列，在给定延迟后再次运行。释放会计入 `tries`，因此频繁释放的任务应改用 `retry_for`，如[限制错误次数](#limiting-errors)所示。
- `delete()` 将任务从队列中移除，不再重试。
- `fail(error)` 使任务永久失败，不再进一步重试。

这些指令在 `handle` 返回 `Ok(())` 时生效。如果 `handle` 返回错误，即使你调用了 `release`，该次尝试仍会算作失败。唯一的例外是[速率限制](rate-limiting.md#outside-a-request)错误：返回 `TooManyAttempts` 会自动将任务释放回队列，直到速率限制允许其运行。

<a name="handling-failures"></a>
### 处理失败

当任务永久失败时，你可能希望通知用户或清理部分完成的工作。在 `handle` 旁边添加一个异步 `failed` 方法，它接收 `&laravel::Error` 以及 `handle` 所能接收的任何注入参数：

```rust
use laravel::model::update;
use laravel::queue::job;

#[job(tries = 3)]
impl ProcessPodcast {
    async fn handle(self) -> laravel::Result<()> {
        // Process the uploaded podcast...

        Ok(())
    }

    async fn failed(self, error: &laravel::Error) -> laravel::Result<()> {
        let mut podcast = self.podcast;

        update!(podcast { failure: Some(error.to_string()) }).await?;

        Ok(())
    }
}
```

`failed` 接收的是从已存储载荷反序列化出来的全新实例，且所有模型字段均会重新加载，因此在 `handle` 期间在内存中所做的变更不会带入 `failed`。

<a name="job-middleware"></a>
## 任务中间件

当多个任务共享相同的守卫或速率限制逻辑时（例如遵守邮件服务商的发送限制，或跳过未验证的用户），请将其提取为任务中间件，而不要在每个 `handle` 方法中重复编写。要防止任务与自身重叠执行，请围绕[缓存锁](cache.md#atomic-locks)构建中间件。

<a name="defining-middleware"></a>
### 定义中间件

任务中间件是一个带有来自 `laravel::queue` 的 `#[middleware]` 注解的异步函数。它接收代表管道剩余部分的 `next` 并返回 `laravel::Result<()>`。例如，下面这个中间件跨所有工作进程将邮件任务[速率限制](rate-limiting.md#outside-a-request)为每秒 14 个，并将超出限制的任务释放回队列等待容量可用：

```rust
use laravel::queue::{Next, middleware};
use laravel::rate_limit::{self, Limit};

#[middleware]
pub async fn mail_rate_limit(next: Next) -> laravel::Result<()> {
    rate_limit::attempt("mail", Limit::per_second(14)).await??;

    next.run().await
}
```

`next.run()` 执行管道的其余部分并返回其结果，使你的任务中间件可以在 `handle` 前后运行代码，或完全跳过它。在 `next` 之前，中间件函数可以接收 `handle` 所接受的任何注入参数，包括用于释放、删除或失败任务的 `&Attempt`。

要将数据从任务传入中间件函数（例如用户 ID），请将这些参数声明在 `next` 之后。`next` 之前的参数由 Laravel 注入，而 `next` 之后的参数则成为你[将中间件分配给任务](#assigning-middleware-to-jobs)时传入的参数（如 `skip_unverified_users(self.user_id)`）。例如，下面这个中间件会在用户尚未验证邮箱时删除任务：

```rust
use laravel::queue::{Attempt, Next, middleware};

use crate::models::User;

#[middleware]
pub async fn skip_unverified_users(
    attempt: &Attempt,
    next: Next,
    user_id: i64,
) -> laravel::Result<()> {
    let verified = User::find(user_id)
        .await?
        .is_some_and(|user| user.email_verified_at.is_some());

    if !verified {
        attempt.delete();
        return Ok(());
    }

    next.run().await
}
```

中间件还可以拦截任务返回的错误。例如，下面这个中间件会在 `handle` 失败时将任务释放回队列，而不是让本次尝试失败：

```rust
#[middleware]
pub async fn release_on_error(attempt: &Attempt, next: Next) -> laravel::Result<()> {
    if let Err(error) = next.run().await {
        tracing::warn!(%error, "releasing the job after an error");
        attempt.release(1.minutes());
    }

    Ok(())
}
```

<a name="assigning-middleware-to-jobs"></a>
### 为任务分配中间件

要为任务附加中间件，请在其 `#[job]` `impl` 块中添加一个 `middleware` 方法，该方法接收 `&self` 并返回单个中间件或它们的元组。按顺序传入任何特定于任务的参数：

```rust
use laravel::queue::{IntoMiddleware, job};

#[job(retry_for = 1.hours())]
impl SendNewsletter {
    fn middleware(&self) -> impl IntoMiddleware {
        (skip_unverified_users(self.user_id), mail_rate_limit)
    }

    async fn handle(self) -> laravel::Result<()> {
        // Send the newsletter...

        Ok(())
    }
}
```

任务中间件按列出的顺序执行，因此这里 `skip_unverified_users` 最先运行，包裹 `mail_rate_limit`，后者再包裹 `handle`。

要仅在满足条件时应用某个中间件，请将其包装在 `Option` 中；Laravel 会跳过任何 `None` 条目：

```rust
fn middleware(&self) -> impl IntoMiddleware {
    (
        skip_unverified_users(self.user_id),
        self.retry_errors.then_some(release_on_error),
    )
}
```

要在多个任务间共享一组中间件，请从辅助函数返回一个 `MiddlewareGroup`，并在每个任务的 `middleware` 方法中返回它：

```rust
use laravel::queue::{IntoMiddleware, MiddlewareGroup, job};

pub fn mail() -> MiddlewareGroup {
    MiddlewareGroup::new().with(mail_rate_limit).with(release_on_error)
}

#[job]
impl SendNewsletter {
    fn middleware(&self) -> impl IntoMiddleware {
        mail()
    }

    async fn handle(self) -> laravel::Result<()> {
        // Send the newsletter...

        Ok(())
    }
}
```

任务的 [`timeout`](#job-options) 同时涵盖其中间件和 `handle` 方法。无论任务在何处执行（包括在 `sync` 连接上以及在[测试尝试](#testing-a-job)中），中间件都会运行。

<a name="job-chains"></a>
## 任务链

任务链（Job chaining）允许你指定一系列按顺序依次运行的任务。只有在前一个任务成功后，才会分发下一个任务；如果任何任务失败，链中其余的任务将不会运行。将任务作为元组传给 `queue::chain` 并 await 它：

```rust
use laravel::prelude::*;
use laravel::queue;

use crate::models::Podcast;

pub async fn publish(podcast: Podcast) -> laravel::Result<Redirect> {
    queue::chain((
        ProcessPodcast { podcast: podcast.clone() },
        OptimizePodcast { podcast_id: podcast.id },
        ReleasePodcast { podcast_id: podcast.id },
    ))
    .await?;

    Ok(Redirect::back())
}
```

`queue::chain` 也接受单个任务或同类型任务的迭代器，并且在动态构建任务链时可以使用 `then` 追加更多任务：

```rust
let mut chain = queue::chain(ProcessPodcast { podcast: podcast.clone() });

if !podcast.transcribed {
    chain = chain.then(TranscribePodcast { podcast_id: podcast.id });
}

chain.then(ReleasePodcast { podcast_id: podcast.id }).await?;
```

每个任务都保留其配置的[选项](#job-options)，因此它会在链继续之前自行重试。[释放自身](#releasing-deleting-and-failing)的任务会暂停任务链直到它成功，而删除自身的任务会让任务链继续执行。由于[模型行已消失](#models-in-jobs)而被删除的任务会结束任务链，不再运行后续任务。

默认情况下，链中的每个任务使用自己的连接和队列。要将链中的每个任务发送到同一个连接或队列，请调用 `on_connection` 和 `on_queue`。调用 `delay` 会延迟链中的第一个任务：

```rust
queue::chain((
    ProcessPodcast { podcast: podcast.clone() },
    OptimizePodcast { podcast_id: podcast.id },
))
.on_connection("redis")
.on_queue("podcasts")
.await?;
```

> [!NOTE]
> 请将任务链中的每个任务都设计为幂等的。如果任务成功了但工作进程未能将链中的下一个任务入队，工作进程将会重试已完成的那个任务。

<a name="adding-jobs-to-the-chain"></a>
### 向链中添加任务

正在运行的任务可以通过 [`&Attempt`](#inside-a-job) 向其活跃的任务链中添加更多任务。`prepend_to_chain` 插入一个或多个立即紧接着运行的任务，而 `append_to_chain` 将它们添加到任务链末尾：

```rust
use laravel::queue::{Attempt, job};

#[job]
impl ProcessPodcast {
    async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
        // ...

        // Run next...
        attempt.prepend_to_chain(TranscribePodcast { podcast_id: self.podcast.id });

        // Run at the end of the chain...
        attempt.append_to_chain((
            NotifyHosts { podcast_id: self.podcast.id },
            UpdatePodcastFeed { podcast_id: self.podcast.id },
        ));

        Ok(())
    }
}
```

这两个方法都接受单个任务、不同类型任务的元组或同类型任务的迭代器。当你向 `prepend_to_chain` 传入多个任务时，它们会在链中剩余任务之前按列出的顺序运行。只有当当前任务成功或删除自身时，添加的任务才会入队。如果当前任务原本不属于任何链，添加任务会开启一条新链。

<a name="chain-failures"></a>
### 任务链失败

当任务链中的某个任务永久失败时，其余任务不会运行。要响应任务链失败，请使用 `catch` 注册一个回调：

```rust
queue::chain((
    ProcessPodcast { podcast: podcast.clone() },
    OptimizePodcast { podcast_id: podcast.id },
))
.catch(PodcastFailed { podcast_id: podcast.id })
.await?;
```

与任务一样，回调是一个派生了 `Queueable` 的结构体，以便 Laravel 将其与任务链一起存储。使用 `#[callback]` 注解其 `impl` 并实现一个接收失败错误的异步 `catch` 方法：

```rust
use laravel::model::update;
use laravel::queue::{Queueable, callback};

use crate::models::Podcast;

#[derive(Queueable)]
pub struct PodcastFailed {
    pub podcast_id: i64,
}

#[callback]
impl PodcastFailed {
    async fn catch(self, error: &laravel::Error) -> laravel::Result<()> {
        let mut podcast = Podcast::find_or_fail(self.podcast_id).await?;

        update!(podcast { failure: Some(error.to_string()) }).await?;

        Ok(())
    }
}
```

工作进程会在运行失败任务的 [`failed` 钩子](#handling-failures)之前立即调用 `catch`。由于回调是内联运行而非作为队列任务运行，它们不会重试；它们返回的任何错误都会报告给你的错误处理器。如果回调的某个模型行已被删除，工作进程会跳过该回调，除非你在其 `#[callback]` 属性中添加 `fail_when_missing_models` 以改为报告 `MissingModels` 错误。对于耗时较长或需要可重试的清理工作，请改为从回调中分发一个任务。

如果你稍后[重试了失败的任务](#failed-jobs)并且它成功了，任务链会从剩余任务处继续执行。

<a name="job-batches"></a>
## 任务批处理

Laravel 的任务批处理（Job batching）允许你并行执行一组任务，并在整个批次完成后运行回调。例如，如果用户上传了一个包含 300 个联系人的 CSV 文件，你可以将导入拆分为三个各处理 100 行的任务，在工作进程间并发处理它们，并在全部三个完成后将导入标记为完成。

将任务传给 `queue::batch` 并 await 它。在这里，`ImportCsv` 是一个导入一部分行的任务：

```rust
use laravel::prelude::*;
use laravel::queue;

pub async fn start(Params(import_id): Params<i64>) -> laravel::Result<Redirect> {
    let batch_id = queue::batch([
        ImportCsv { import_id, rows: 1..=100 },
        ImportCsv { import_id, rows: 101..=200 },
        ImportCsv { import_id, rows: 201..=300 },
    ])
    .name("Import CSV")
    .then(ImportFinished { import_id })
    .catch(ImportFinished { import_id })
    .await?;

    Ok(Redirect::to(format!("/imports/{import_id}/batches/{batch_id}")))
}
```

`queue::batch` 接受同类型任务的迭代器或不同类型任务的元组。await 会分发所有任务并返回批处理的 `BatchId`，你可以用它来[检查进度](#inspecting-batches)。批处理中的任务可能以任意顺序完成。调用 `on_connection` 和 `on_queue` 可将批处理中的每个任务路由到特定连接和队列。

<a name="the-batches-tables"></a>
### 批处理表

Laravel 在两张数据库表 `job_batches` 和 `job_batch_jobs` 中跟踪批处理进度。应用的 `create_jobs_table` 迁移会与 [jobs 表](#the-jobs-table)一起创建它们，因此在分发第一个批处理前请先运行迁移。

无论由哪个队列驱动运行这些任务，批处理记录都存储在你的默认数据库连接上。

<a name="batch-callbacks"></a>
### 批处理回调

你可以为批处理生命周期中的三个节点注册[回调](#chain-failures)。工作进程会在你的回调上调用对应的方法：

| 方法 | 调用时机 | 可选参数 |
| --- | --- | --- |
| `then` | 批处理中的每个任务都成功时 | `&Batch` |
| `catch` | 批处理中第一个任务永久失败时 | `&Batch` 与 `&laravel::Error` |
| `finally` | 每个任务都已结束时（无论成功、失败还是被跳过） | `&Batch` |

例如，下面这个回调会将 `Import` 模型标记为完成或记录失败原因：

```rust
use laravel::model::update;
use laravel::queue::{Queueable, callback};

use crate::models::Import;

#[derive(Queueable)]
pub struct ImportFinished {
    pub import_id: i64,
}

#[callback]
impl ImportFinished {
    async fn then(self) -> laravel::Result<()> {
        let mut import = Import::find_or_fail(self.import_id).await?;

        update!(import { completed: true }).await?;

        Ok(())
    }

    async fn catch(self, error: &laravel::Error) -> laravel::Result<()> {
        let mut import = Import::find_or_fail(self.import_id).await?;

        update!(import { failure: Some(error.to_string()) }).await?;

        Ok(())
    }
}
```

`&Batch` 参数反映回调运行那一刻批处理的状态。你可以多次调用 `then`、`catch` 和 `finally` 来注册额外的回调。

对于单一用途的回调，你可以改用 `#[callback]` 注解一个异步函数。拥有所有权的参数（如 `import_id`）会随批处理一起存储，而框架参数（如 `&Batch`）会在运行时注入：

```rust
use laravel::queue::Batch;

#[callback]
async fn log_import(import_id: i64, batch: &Batch) {
    tracing::info!(
        import_id,
        jobs = batch.total_jobs(),
        failed = batch.failed_jobs(),
        "import finished",
    );
}

queue::batch(jobs).finally(log_import(import_id)).await?;
```

<a name="chains-and-batches"></a>
### 任务链与批处理

批处理可以包含[任务链](#job-chains)。每条链会按顺序运行其任务，同时与批处理中的其他条目并行运行：

```rust
queue::batch((
    queue::chain(ReleasePodcast { podcast_id: 1 })
        .then(SendReleaseNotification { podcast_id: 1 }),
    queue::chain(ReleasePodcast { podcast_id: 2 })
        .then(SendReleaseNotification { podcast_id: 2 }),
))
.then(ReleaseFinished)
.await?;
```

批处理也可以作为任务链中的一个步骤。当批处理中的每个任务都完成后，任务链才会继续推进：

```rust
queue::chain(FlushPodcastCache)
    .then(queue::batch([ReleasePodcast { podcast_id: 1 }, ReleasePodcast { podcast_id: 2 }]))
    .then(queue::batch([
        SendReleaseNotification { podcast_id: 1 },
        SendReleaseNotification { podcast_id: 2 },
    ]))
    .await?;
```

如果批处理被取消（例如其中某个任务失败），外层任务链也会停止。

<a name="adding-jobs-and-cancelling-batches"></a>
### 添加任务与取消批处理

批处理中的任务可以通过 [`&Attempt`](#inside-a-job) 动态向其所属批处理添加更多任务。对于大型导入，你的处理函数可以只分发一个启动任务在后台拆分文件，而不是在 HTTP 请求期间构建数千个任务：

```rust
use laravel::queue::{Attempt, Queueable, job};

#[derive(Queueable)]
pub struct SplitImport {
    pub import_id: i64,
}

#[job]
impl SplitImport {
    async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
        let import = Import::find_or_fail(self.import_id).await?;

        let jobs = (0..import.total_rows)
            .step_by(100)
            .map(|start| ImportCsv { import_id: import.id, rows: start + 1..=start + 100 });

        attempt.add_to_batch(jobs);

        Ok(())
    }
}
```

批处理会保持打开状态，直到所有新添加的任务也全部完成。要在任务内部取消批处理，请调用 `attempt.cancel_batch()`；工作进程会跳过任何剩余的待处理任务，且批处理的 `then` 回调将不会运行。在任务外部，使用 `queue::cancel_batch(batch_id).await?` 取消批处理。

<a name="inspecting-batches"></a>
### 检查批处理

使用 `queue::find_batch` 按 ID 查找批处理并报告其进度。如果没有匹配的批处理，它会返回 `None`：

```rust
use laravel::prelude::*;
use laravel::queue::{self, Batch, BatchId};

pub async fn show(Params(batch_id): Params<BatchId>) -> laravel::Result<Json<Batch>> {
    let batch = queue::find_batch(batch_id).await?.or_abort(404)?;

    Ok(Json(batch))
}
```

`Batch` 实现了 `Serialize`，因此你可以直接将其作为 JSON 返回。它提供了 0 到 100 的百分比 `progress`，以及 `total_jobs`、`pending_jobs`、`failed_jobs`、`is_finished` 和 `is_cancelled`。

<a name="batch-failures"></a>
### 批处理失败

默认情况下，当批处理中的任何任务永久失败时，Laravel 会取消该批处理、调用其 `catch` 回调并跳过剩余任务。如果希望即使部分任务失败也继续处理其余任务，请调用 `allow_failures`：

```rust
queue::batch(jobs).allow_failures().catch(ImportFinished { import_id }).await?;
```

启用 `allow_failures` 后，`catch` 回调会在首次失败时运行，而 `then` 回调仅在所有失败任务都已重试并成功后才会运行。你可以使用 `queue:retry-batch` 重试批处理中的所有失败任务。未启用 `allow_failures` 的批处理在首次失败时即被取消，无法以此方式重试：

```shell
laravel queue:retry-batch 0199f3c2-5b8d-7f3e-9a16-2d4b8e0c7f53
```

重试的任务可能会向已完成的批处理添加新任务或恢复其任务链。在这种情况下，批处理会保持打开直到那些任务完成，然后再次运行其 `finally` 回调，因此请确保 `finally` 回调是幂等的。

<a name="pruning-batches"></a>
### 清理批处理

已完成的批处理记录会保留在数据库中，直到你清理它们。`queue:prune-batches` 会移除 24 小时前完成的批处理。传入 `--hours` 可保留更长时间，并在 `src/console/mod.rs` 中每天[调度](scheduling.md)该命令：

```rust
use laravel::schedule::{self, Schedule};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.command("queue:prune-batches --hours=48").daily();
}
```

传入 `--unfinished=N` 还可清理超过 `N` 小时的未完成批处理，或传入 `--cancelled=N` 清理已取消的批处理。请仅清理你不再打算重试的未完成批处理，因为一旦删除，它们的回调将永远不会运行。

<a name="running-the-worker"></a>
## 运行工作进程

使用 `queue:work` 命令启动队列工作进程以开始处理队列任务：

```shell
laravel queue:work
```

工作进程会持续运行直到你停止它，并打印每个任务的名称（省略前导 `app::`）、结果和耗时：

```text
◆ jobs::ProcessPodcast  412.4ms
▲ jobs::SendInvoice retrying  18.2ms
  the payment service timed out
```

由于工作进程是长时运行进程，它们会一直运行启动时的编译二进制文件，直到被重启。在本地开发期间，你可以使用 `npm run dev` 而无需单独管理工作进程终端。它会同时启动 Web 服务器、队列工作进程和 Vite 开发服务器，并在每次 Rust 代码或 `.env` 文件更改时自动重新构建并重启服务器和工作进程：

```shell
npm run dev
```

<a name="worker-options"></a>
### 工作进程选项

默认情况下，工作进程处理默认连接上的默认队列。你可以传入特定连接名称或按优先级顺序列出多个队列。列出多个队列时，工作进程会先清空高优先级队列，然后再从低优先级队列拉取任务：

```shell
laravel queue:work redis
laravel queue:work --queue=high,default
```

| 选项 | 说明 | 默认值 |
| --- | --- | --- |
| `[connection]` | 要处理的队列连接 | 默认连接 |
| `--queue=high,default` | 按优先级顺序处理的队列 | 连接的默认队列 |
| `--concurrency=4` | 并发处理的任务数量 | `1` |
| `--sleep=3` | 当没有可用任务时再次轮询前等待的秒数 | `3` |
| `--max-jobs=1000` | 处理完指定数量的任务后退出 | 无限制 |
| `--max-time=3600` | 运行指定秒数后退出 | 无限制 |
| `--stop-when-empty` | 当所有监控的队列都为空时退出 | 关闭 |

退出前，工作进程会完成当前正在执行的所有任务。

队列工作进程也会与 HTTP 服务器一起运行应用的[定时滴答（ticks）](tasks.md#ticks)。如果某个滴答仅适用于 Web 请求（例如刷新 HTTP 处理函数缓冲的计数器），请使用 `.when(|host| host.is_server())` 限制它。

<a name="worker-concurrency"></a>
### 工作进程并发度

要在单个工作进程内并发处理多个任务，请传入 `--concurrency`：

```shell
laravel queue:work --concurrency=8
```

由于并发任务共享同一个工作进程，并发处理最适合等待网络或数据库的 I/O 密集型任务。请将 CPU 繁重或阻塞的工作（如图片处理）卸载到 [`task::spawn_blocking`](tasks.md#blocking-work)，以免阻塞其他任务。你也可以在一台或多台服务器上运行多个工作进程；每个任务只会被一个工作进程认领。

<a name="running-workers-in-production"></a>
### 在生产环境中运行工作进程

在生产环境中，请在 systemd 或 Supervisor 等进程管理器下运行队列工作进程，以便它们在退出时自动重启：

```ini
# /etc/systemd/system/app-worker.service
[Unit]
Description=Queue worker
After=network.target

[Service]
WorkingDirectory=/srv/app
ExecStart=/srv/app/app queue:work --concurrency=4
Restart=always
KillSignal=SIGTERM
TimeoutStopSec=150

[Install]
WantedBy=multi-user.target
```

当工作进程收到 `SIGTERM` 时，它会停止认领新任务并等待正在执行的任务完成。请将进程管理器的停止超时设置为最长任务 `timeout` 的两倍以上，以便在最后一次尝试时超时的任务仍有时间运行其 `failed` 钩子。

如果工作进程被突然杀死或其服务器崩溃，另一个工作进程大约在一分钟后会重新认领其正在执行的任务。被中断的运行会计为一次尝试。

<a name="laravel-cloud-workers"></a>
### 在 Laravel Cloud 上运行工作进程

使用[托管队列](#laravel-cloud)部署到 [Laravel Cloud](https://cloud.laravel.com) 时，你无需配置 systemd、Supervisor 或手动调整工作进程集群规模。Laravel Cloud 会持续监控你的队列，并根据队列深度、任务延迟和吞吐量自动扩缩工作进程并发度。

在流量高峰期间，Cloud 会启动额外的工作进程以在等待时间累积前消化积压任务。当队列空闲时，工作进程可以缩容至零，使你无需为突发之间的空闲算力付费。每次部署时工作进程也会自动滚动更新，且 Laravel Cloud 控制面板提供队列深度、吞吐量和失败任务的实时可视化。

<a name="restarting-workers"></a>
### 重启工作进程

由于工作进程会一直运行启动时的二进制文件，请在每次部署时重启它们。运行 `queue:restart` 会通知所有正在运行的工作进程完成当前任务并优雅退出，以便你的进程管理器使用新版本重新启动它们：

```shell
laravel queue:restart
```

重启信号通过你的默认[缓存](cache.md)存储进行协调，因此请使用 `database` 或 `redis` 等共享存储。

<a name="pausing-queues"></a>
### 暂停队列

要在不关闭工作进程的情况下阻止工作进程从特定队列认领任务（例如在维护期间），请暂停该队列。指定 `connection:queue`，或仅传入队列名称以针对默认连接：

```shell
laravel queue:pause database:emails
laravel queue:pause emails
```

工作进程会完成已在运行的任务，并保持暂停队列上的新任务不动，直到你使用 `queue:continue` 恢复它：

```shell
laravel queue:continue database:emails
```

向 `queue:pause` 或 `queue:continue` 传入 `--all` 可暂停或恢复所有连接上的所有队列。与 `queue:restart` 一样，暂停状态通过你的默认缓存存储共享。

<a name="counting-jobs"></a>
### 统计任务数量

要监控队列深度，请在队列管理器上调用 `sizes`，例如在队列积压时发出告警的定时健康检查中：

```rust
use laravel::queue;

if let Some(sizes) = queue::manager().sizes("database", "emails").await? {
    tracing::info!(
        pending = sizes.pending,
        running = sizes.reserved,
        total = sizes.total(),
        "emails",
    );
}
```

`pending` 报告准备运行的任务数，`delayed` 报告正在等待延迟到期的任务数，`reserved` 报告当前正在处理的任务数。对于不支持队列深度查询的驱动，`sizes` 返回 `None`，且 SQS 的计数为近似值。

<a name="failed-jobs"></a>
## 失败的任务

事情并不总是按计划进行。当任务永久失败时，Laravel 会将其记录在 `failed_jobs` 表中。运行 `queue:failed` 可查看失败的任务，按最新失败排在最前面：

```shell
laravel queue:failed
```

要重试失败的任务，请将其 ID 传给 `queue:retry`，或传入 `all` 重试所有失败任务。重试的任务会以全新的尝试次数被推回其原始连接和队列：

```shell
laravel queue:retry 0199f3c2-5b8d-7f3e-9a16-2d4b8e0c7f53
laravel queue:retry all
```

要删除单个失败任务，请将其 ID 传给 `queue:forget`。要清空整张表，请运行 `queue:flush`，或传入 `--hours=48` 仅删除 48 小时前失败的任务。你可以定时调度 `queue:flush` 以控制表大小：

```shell
laravel queue:forget 0199f3c2-5b8d-7f3e-9a16-2d4b8e0c7f53
laravel queue:flush --hours=48
```

要从队列中删除所有待处理任务，请运行 `queue:clear`：

```shell
laravel queue:clear redis --queue=emails
```

> [!NOTE]
> 使用 [Laravel Cloud 托管队列](#laravel-cloud)时，永久失败的任务在 Laravel Cloud 控制面板中跟踪，而不是在你数据库的 `failed_jobs` 表中。你可以直接从控制面板检查错误详情和载荷、重试单个或批量失败任务以及删除失败记录，无需在服务器上运行 CLI 命令。

<a name="events"></a>
## 事件

工作进程在处理任务时会分发位于 `laravel::queue::events` 中的[事件](events.md)。监听器在任务的上下文中运行，并继承任务分发时携带的或执行期间添加的所有[上下文值](context.md)。

`JobProcessed` 和 `JobFailed` 都包含一个类型为 `JobInfo` 的 `event.job` 字段，用于描述任务：`id`、`name`、`connection`、`queue` 以及从 1 开始的 `attempt` 次数。

`JobProcessed` 在每次尝试后触发，附带 `event.duration` 和 `event.outcome`（取值为 `Succeeded`、`Released`、`Deleted`、`Debounced`、`MissingModels`、`Retrying` 或 `Failed` 之一）。工作进程因[模型行被删除](#models-in-jobs)而删除的任务会报告 `MissingModels`，使你可以统计或告警这些任务而无需让它们失败。例如，下面这个监听器会在任务耗时超过 30 秒时记录警告：

```rust
use laravel::event::{Event, listener};
use laravel::prelude::*;
use laravel::queue::events::JobProcessed;

#[listener]
pub async fn warn_about_slow_jobs(event: Event<JobProcessed>) -> laravel::Result<()> {
    if event.duration > 30.seconds() {
        tracing::warn!(
            job = %event.job.name,
            queue = %event.job.queue,
            duration = %event.duration,
            "slow job",
        );
    }

    Ok(())
}
```

`JobFailed` 在任务永久失败后、其 `failed` 钩子运行之后触发。由于失败的任务已经报告给你的[错误处理器](errors.md#reporting-errors)，当你需要自定义告警或指标时请监听 `JobFailed`。除了 `event.job`，它还提供 `event.error`，你可以使用 `is::<E>()` 或 `downcast_ref::<E>()` 检查它：

```rust
use laravel::event::{Event, listener};
use laravel::queue::events::JobFailed;
use laravel::queue::{JobTimedOut, MissingModels};

#[listener]
pub async fn notify_on_job_failure(event: Event<JobFailed>) -> laravel::Result<()> {
    let reason = if event.error.is::<JobTimedOut>() {
        "timed out"
    } else if event.error.is::<MissingModels>() {
        "lost its models"
    } else {
        "failed"
    };

    tracing::error!(
        id = %event.job.id,
        job = %event.job.name,
        queue = %event.job.queue,
        attempt = event.job.attempt,
        error = %event.error,
        "job {reason}",
    );

    Ok(())
}
```

可以在 `event.error` 上匹配的常见错误类型包括：

| 错误类型 | 原因 |
| --- | --- |
| `laravel::queue::JobTimedOut` | 尝试超过了任务配置的 `timeout` |
| `laravel::queue::MissingModels` | 带有 `fail_when_missing_models` 的任务运行前，其模型字段的数据库记录已被删除 |
| `laravel::rate_limit::TooManyAttempts` | 受速率限制的任务在其 `retry_for` 窗口过期前未能运行 |
| 应用错误 | 从 `handle` 返回或传给 `attempt.fail(error)` 的任意错误类型 |

`sync` 连接和 `dispatch_sync` 不会分发这些事件。

<a name="writing-a-driver"></a>
## 编写驱动

扩展包可以通过注册自定义驱动来支持其他队列后端（如 Cloudflare Queues）。实现 `Driver` 以推送、保留和清空任务，并实现 `ReservedJob` 以管理每个已保留任务的租约和完成状态。Laravel 的工作进程会自动处理重试、超时和失败任务记录，并按 `HEARTBEAT` 间隔针对 `LEASE` 持续时间续期活跃的保留状态，因此驱动只需管理任务存储和保留即可。

下面是使用 Laravel [HTTP 客户端](http-client.md)编写的 Cloudflare Queues HTTP 拉取 API 驱动示例：

```rust
use std::time::Duration;

use laravel::http::client::{self, PendingRequest};
use laravel::queue::{Driver, LEASE, Reservation, ReservedJob};
use serde::Deserialize;
use serde_json::json;

#[derive(Debug, Clone)]
pub struct CloudflareSettings {
    pub account_id: String,
    pub token: String,
}

#[derive(Clone)]
pub struct CloudflareDriver {
    settings: CloudflareSettings,
}

impl CloudflareDriver {
    fn queue_api(&self, queue: &str) -> PendingRequest {
        client::base_url(format!(
            "https://api.cloudflare.com/client/v4/accounts/{}/queues/{queue}",
            self.settings.account_id
        ))
        .token(&self.settings.token)
        .accept_json()
        .ensure_successful()
    }
}

pub struct CloudflareJob {
    driver: CloudflareDriver,
    queue: String,
    payload: String,
    attempts: u32,
    lease_id: String,
}

#[derive(Deserialize)]
struct Envelope<T> {
    result: T,
}

#[derive(Deserialize)]
struct PullResult {
    messages: Vec<PulledMessage>,
}

#[derive(Deserialize)]
struct PulledMessage {
    body: String,
    attempts: u32,
    lease_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AckResult {
    #[serde(default)]
    ack_count: u64,
    #[serde(default)]
    retry_count: u64,
}

impl Driver for CloudflareDriver {
    type Job = CloudflareJob;

    async fn push(
        &self,
        queue: &str,
        payload: String,
        delay: Duration,
    ) -> laravel::Result<()> {
        self.queue_api(queue)
            .post("/messages")
            .json(json!({
                "body": payload,
                "content_type": "text",
                "delay_seconds": delay.as_secs(),
            }))
            .await?;

        Ok(())
    }

    async fn reserve(&self, queues: &[String]) -> laravel::Result<Option<CloudflareJob>> {
        for queue in queues {
            let response: Envelope<PullResult> = self
                .queue_api(queue)
                .post("/messages/pull")
                .json(json!({
                    "batch_size": 1,
                    "visibility_timeout_ms": LEASE.as_millis(),
                }))
                .await?
                .json()?;

            if let Some(message) = response.result.messages.into_iter().next() {
                return Ok(Some(CloudflareJob {
                    driver: self.clone(),
                    queue: queue.clone(),
                    payload: message.body,
                    attempts: message.attempts,
                    lease_id: message.lease_id,
                }));
            }
        }

        Ok(None)
    }

    async fn clear(&self, queue: &str) -> laravel::Result<u64> {
        self.queue_api(queue)
            .post("/purge")
            .json(json!({ "delete_messages_permanently": true }))
            .await?;

        Ok(0)
    }
}

impl ReservedJob for CloudflareJob {
    fn queue(&self) -> &str {
        &self.queue
    }

    fn payload(&self) -> &str {
        &self.payload
    }

    fn attempts(&self) -> u32 {
        self.attempts
    }

    async fn renew(&self) -> laravel::Result<Reservation> {
        // Cloudflare Queues sets the visibility window on pull rather than renewing per lease...
        Ok(Reservation::Held)
    }

    async fn delete(&self) -> laravel::Result<Reservation> {
        let response: Envelope<AckResult> = self
            .driver
            .queue_api(&self.queue)
            .post("/messages/ack")
            .json(json!({ "acks": [{ "lease_id": self.lease_id }] }))
            .await?
            .json()?;

        if response.result.ack_count > 0 {
            Ok(Reservation::Held)
        } else {
            Ok(Reservation::Lost)
        }
    }

    async fn release(&self, delay: Duration) -> laravel::Result<Reservation> {
        let response: Envelope<AckResult> = self
            .driver
            .queue_api(&self.queue)
            .post("/messages/ack")
            .json(json!({
                "retries": [{
                    "lease_id": self.lease_id,
                    "delay_seconds": delay.as_secs(),
                }],
            }))
            .await?
            .json()?;

        if response.result.retry_count > 0 {
            Ok(Reservation::Held)
        } else {
            Ok(Reservation::Lost)
        }
    }
}
```

如果保留状态已过期且另一个工作进程认领了该任务，请从 `renew`、`delete` 或 `release` 返回 `Reservation::Lost`，通知当前工作进程停止操作该任务。你还可以覆盖 `Driver::bulk` 以支持批量推送、覆盖 `Driver::sizes` 以报告 `QueueSizes`，以及覆盖 `ReservedJob::fail`（如果你的后端自行记录失败任务）。

在服务提供者的 `register` 方法中按名称注册你的驱动：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

impl ServiceProvider for CloudflareQueueServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.queue().extend("cloudflare", async |_app, definition| {
            let settings = definition.settings::<CloudflareSettings>()?.clone();

            Ok(CloudflareDriver { settings })
        });
    }
}
```

然后配置一个引用该驱动的[自定义连接](#defining-your-own-connections)，并传入你的驱动所需的任何自定义设置：

```rust
use laravel::config::queue::ConnectionConfig;

queue.add_connection(
    "cloudflare",
    ConnectionConfig::custom("cloudflare")
        .queue("emails-queue-id")
        .settings(CloudflareSettings {
            account_id: env.get("CLOUDFLARE_ACCOUNT_ID").unwrap_or_default(),
            token: env.get("CLOUDFLARE_API_TOKEN").unwrap_or_default(),
        }),
);
```

> [!NOTE]
> Laravel 会在首次使用时为每个已配置的连接调用一次你的驱动工厂，并在应用的整个生命周期内缓存该实例，在并发请求和工作进程之间共享它。基于 TCP 协议构建的驱动应在内部维护连接池或重连客户端，而基于 `laravel::http::client` 构建的驱动会自动共享 Laravel 的池化 HTTP 客户端。

<a name="testing"></a>
## 测试

测试分发任务的代码时，你通常希望验证正确的任务已被加入队列而无需实际执行它，然后再单独测试任务的逻辑。

在测试中，Laravel 默认将所有任务路由到 `sync` 连接，即使任务、任务链、批处理或队列通知指定了其他连接也是如此。除非你模拟队列，否则分发的任务会立即执行。要针对真实的队列后端进行测试，请在测试配置中覆盖 `QUEUE_CONNECTION`。

<a name="faking-the-queue"></a>
### 模拟队列

调用 `queue::fake()` 拦截已分发的任务而不推送或执行它们，然后针对返回的模拟对象进行断言：

```rust
use laravel::queue;
use laravel::testing::prelude::*;

#[laravel::test]
async fn uploading_a_podcast_queues_it_for_processing(app: Application) {
    let queue = queue::fake();

    app.post("/podcasts").json(json!({ "title": "Episode 1" })).await.assert_redirect();

    queue.assert_pushed::<ProcessPodcast>();
    queue.assert_pushed_times::<ProcessPodcast>(1);

    queue.assert_pushed_where::<ProcessPodcast>(|job| {
        job.podcast.title == "Episode 1" && job.queue() == "default"
    });
}
```

谓词接收反序列化后的任务，以及 `id()`、`connection()`、`queue()` 和 `delay()`。`connection()` 反映分发时请求的连接，`delay()` 可直接与时间跨度比较（例如 `job.delay() == 10.minutes()`）。你还可以使用 `assert_not_pushed::<T>()`、`assert_not_pushed_where` 和 `assert_nothing_pushed()` 进行断言。

该模拟对象遵循数据库事务，仅在提交后记录任务。它还会对每个任务执行一次往返序列化，因此序列化 bug 会立即导致测试失败。诸如 `job.user` 之类的模型字段会在不含关联关系的情况下保留，且在谓词内部不需要访问数据库。

要仅模拟特定任务类型，或模拟除特定任务之外的所有任务，请链式调用 `only` 或 `except`。未被模拟的任务会正常分发：

```rust
let queue = queue::fake().only::<ProcessPodcast>();
let queue = queue::fake().except::<SendInvoice>();
```

该模拟对象在其句柄被丢弃前一直保持激活状态。

<a name="testing-a-job"></a>
### 测试单个任务

要直接测试任务的 `handle` 方法，请使用 `app.job(..)` 执行单次尝试并对结果进行断言。例如，下面这个测试验证 `ProcessPodcast` 在上传未完成时会将自身释放回队列：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn uploading_podcasts_are_released(app: Application) -> laravel::Result<()> {
    let podcast = create!(Podcast { title: "Episode 1", uploaded: false }).await?;

    app.job(ProcessPodcast { podcast })
        .await
        .assert_released_after(30.seconds());

    Ok(())
}
```

任务会像在工作进程上一样经过其[中间件](#job-middleware)运行。调用 `attempt(n)` 可模拟特定的重试次数以供 `attempt.number()` 使用。可用的结果断言包括 `assert_succeeded`、`assert_released`、`assert_released_after`、`assert_deleted`、`assert_failed` 和 `assert_failed_with::<E>()`。测试尝试仅运行一次，不会重试或调用 `failed`。

<a name="testing-chains"></a>
### 测试任务链

[队列模拟](#faking-the-queue)会连同第一个任务一起记录每条任务链。使用 `assert_chained` 传入任务类型元组以验证任务链的顺序：

```rust
let queue = queue::fake();

app.post("/orders/42/ship").await.assert_redirect();

queue.assert_chained::<(ShipOrder, RecordShipment, UpdateInventory)>();
```

要检查链中后续任务的载荷，请在 `assert_pushed_where` 内部调用 `chain().get::<T>(index)`：

```rust
queue.assert_pushed_where::<ShipOrder>(|job| {
    job.chain().get::<RecordShipment>(0).is_some_and(|next| next.order_id == 42)
});
```

要测试[动态修改其任务链](#adding-jobs-to-the-chain)的任务，请使用 [`app.job(..)`](#testing-a-job) 运行它，并传入任务类型或任务类型元组调用 `assert_chained`：

```rust
app.job(ProcessPodcast { podcast })
    .await
    .assert_succeeded()
    .assert_chained::<TranscribePodcast>();
```

<a name="testing-batches"></a>
### 测试批处理

[队列模拟](#faking-the-queue)会拦截已分发的批处理，而不会写入批处理表或执行其任务。使用 `assert_batched` 对已分发的批处理进行断言：

```rust
let queue = queue::fake();

app.post("/imports").json(json!({ "file": "contacts.csv" })).await.assert_redirect();

queue.assert_batched(|batch| {
    batch.name() == Some("Import CSV")
        && batch.jobs().len() == 3
        && batch.jobs().get::<ImportCsv>(0).is_some_and(|job| job.rows == (1..=100))
});
```

在谓词内部，你还可以检查 `then()`、`catch()`、`finally()` 和 `allows_failures()`。调用 `queue.assert_nothing_batched()` 可验证没有分发任何批处理。

由于模拟对象不会执行批处理回调，你可以使用 `app.callback` 直接测试回调。默认情况下，回调接收一个合成的单任务批处理，你可以使用 `total_jobs`、`failed_jobs` 及相关构建器方法自定义它：

```rust
app.callback(ImportFinished { import_id: 7 }).total_jobs(3).then().await?;
```

要测试向其批处理添加任务或取消批处理的任务，请使用 `app.job(..).in_batch()` 执行它，并使用 `added_to_batch()` 或 `assert_batch_cancelled()` 进行断言：

```rust
let result = app.job(ImportCsv { rows: 1..=100 }).in_batch().await;

result.assert_succeeded();

assert_eq!(result.added_to_batch().len(), 1);
assert!(
    result
        .added_to_batch()
        .get::<ImportCsv>(0)
        .is_some_and(|job| job.rows == (101..=200))
);

app.job(ImportCsv { rows: 1..=0 })
    .in_batch()
    .await
    .assert_batch_cancelled();
```
