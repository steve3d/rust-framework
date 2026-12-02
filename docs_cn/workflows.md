# 工作流（Workflows）

- [简介](#introduction)
    - [运行如何推进](#how-a-run-advances)
- [配置与安装](#setup)
    - [工作流表](#the-workflow-tables)
    - [选择存储](#choosing-a-store)
- [定义工作流](#defining-workflows)
- [启动运行](#starting-runs)
    - [仅启动一次运行](#starting-a-run-once)
    - [属性](#attributes)
    - [删除运行数据](#deleting-a-runs-data)
- [步骤](#steps)
    - [重试与超时](#retries-and-timeouts)
    - [永久性步骤失败](#permanent-step-failures)
    - [并行步骤](#parallel-steps)
- [`handle` 的规则](#rules-for-handle)
    - [在运行执行期间修改工作流](#changing-a-workflow-with-runs-in-flight)
- [休眠](#sleeping)
- [等待与恢复](#waiting-and-resuming)
    - [提前恢复](#early-resumes)
    - [类型化令牌](#typed-tokens)
    - [恢复 URL](#resume-urls)
    - [收件箱（Inboxes）](#inboxes)
- [检查与取消运行](#inspecting-and-cancelling-runs)
    - [命令](#commands)
- [事件](#events)
- [编写存储驱动](#writing-a-store)
- [测试](#testing)
    - [模拟启动](#faking-starts)
    - [在测试中运行工作流](#running-a-workflow-in-a-test)
    - [测试等待与恢复](#testing-waits-and-resumes)

<a name="introduction"></a>
## 简介

应用中的某些流程横跨数天而非几秒钟。新用户引导流程可能包括发送欢迎邮件、等待三天，然后如果用户尚未创建项目则发送入门提示。仅用[队列](queues.md)实现这一流程需要串联延迟任务、在状态列中跟踪进度，并为停滞用户调度扫描命令。

工作流（Workflows）让你能够将整个流程表达为单个异步函数。Laravel 会确保每个步骤只执行一次、持久化其结果，并在休眠、外部 Webhook、部署和工作进程重启之间恢复执行：

```rust
// src/workflows/onboard_user.rs
use laravel::queue::Queueable;
use laravel::time::ToSpan;
use laravel::workflow::{Run, workflow};

#[derive(Queueable)]
pub struct OnboardUser {
    pub user_id: i64,
}

#[workflow]
impl OnboardUser {
    async fn handle(self, run: &Run) -> laravel::Result<()> {
        run.step("send welcome email", self.send_welcome_email()).await?;

        run.sleep(3.days()).await?;

        if run.step("count projects", self.count_projects()).await? == 0 {
            run.step("send tips", self.send_tips()).await?;
        }

        Ok(())
    }
}
```

<a name="how-a-run-advances"></a>
### 运行如何推进

工作流运行在你现有的队列工作进程和连接上，因此无需部署额外的基础设施。每次推进都作为队列任务执行：工作进程从头调用 `handle`，立即重放结果已存储的所有步骤，并运行下一个尚未记录的步骤。

当执行到达休眠、等待或步骤重试退避时，运行会挂起。工作进程结束当前任务，并按相应的延迟调度下一次推进。工作流休眠期间不会占用任何空闲工作进程，因此等待两周的运行在此期间不消耗任何资源。

<a name="setup"></a>
## 配置与安装

工作流需要由支持延迟任务的连接（如 `database`、`redis` 或 `sqs`）支持的[队列工作进程](queues.md#running-the-worker)。

<a name="the-workflow-tables"></a>
### 工作流表

`database` 工作流存储在默认数据库连接上的五张表中持久化运行状态。由于新建应用默认不包含这些表，请在启动工作流前添加一个仅包含 `workflow::tables!` 宏的[迁移](migrations.md)。该宏会创建全部五张表：

```rust
// database/migrations/2026_01_01_000000_create_workflow_tables.rs
laravel::workflow::tables!();
```

如果你想修改这些表（例如添加索引），请将宏替换为其展开后的迁移代码并进行编辑：

```rust
// database/migrations/2026_01_01_000000_create_workflow_tables.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("workflow_runs", |table| {
            table.string("id").length(36).primary();
            table.string("workflow");
            table.long_text("input");
            table.long_text("context");
            table.string("connection");
            table.string("queue");
            table.string("status").length(16);
            table.long_text("output").nullable();
            table.text("error").nullable();
            table.timestamp("wake_at").nullable();
            table.timestamp("leased_until").nullable();
            table.string("lease_token").length(36).nullable();
            table.timestamp("created_at");
            table.timestamp("finished_at").nullable();
            table.string("unique_key").nullable().unique();
            table.boolean("purge_data").default(false);

            table.index(["workflow", "id"]);
            table.index(["status", "wake_at"]);
            table.index("finished_at");
        })
        .await?;

    tx.schema()
        .create("workflow_steps", |table| {
            table.id();
            table.string("run_id").length(36);
            table.string("kind").length(8);
            table.string("name");
            table.string("status").length(16);
            table.integer("tries");
            table.long_text("output").nullable();
            table.text("error").nullable();
            table.timestamp("wake_at").nullable();
            table.timestamp("started_at");
            table.timestamp("finished_at").nullable();

            table.unique(["run_id", "kind", "name"]);
        })
        .await?;

    tx.schema()
        .create("workflow_waits", |table| {
            table.string("token").primary();
            table.string("run_id").length(36);
            table.integer("number").nullable();
            table.timestamp("resumed_at").nullable();

            table.index("run_id");
        })
        .await?;

    tx.schema()
        .create("workflow_resumes", |table| {
            table.string("run_id").length(36);
            table.string("token");
            table.big_integer("number");
            table.long_text("value");
            table.timestamp("created_at");

            table.primary(["run_id", "token", "number"]);
        })
        .await?;

    tx.schema()
        .create("workflow_attributes", |table| {
            table.string("run_id").length(36);
            table.string("name");
            table.string("value");

            table.primary(["run_id", "name"]);
            table.index(["name", "value"]);
        })
        .await
}
```

要将这些表存储在单独的数据库连接上，请设置 `DB_WORKFLOW_CONNECTION`。

<a name="choosing-a-store"></a>
### 选择存储

默认情况下，Laravel 将工作流运行存储在 `database` 存储中，并在测试中切换到 `memory` 存储，使工作流测试不需要数据库表。设置 `WORKFLOW_STORE` 可选择其他存储。由于 `memory` 存储会在进程退出时丢失所有状态，切勿在生产环境中使用它。

你可以在 `src/config/workflow.rs` 中定义额外的存储，例如指向另一个连接的数据库存储，或由扩展包提供的自定义存储：

```rust
// src/config/workflow.rs
use laravel::config::workflow::{DatabaseStore, Workflow};
use laravel::config::{self, Env};

#[config::section]
fn workflow(env: &Env) -> Workflow {
    let mut workflow = Workflow::from_env(env);

    workflow.add_store("database", DatabaseStore::new().connection("workflows"));

    workflow
}
```

<a name="defining-workflows"></a>
## 定义工作流

与[任务](queues.md#creating-jobs)类似，工作流是一个派生了 `Queueable` 的结构体，并配有一个 `#[workflow]` `impl` 块。将每个工作流放在 `src/workflows/` 下的独立文件中。

结构体的字段构成工作流的输入。Laravel 会在运行启动时持久化它们，并在每次推进时向 `handle` 提供一份全新反序列化的副本。模型字段仅序列化其主键并在每次推进时重新加载，因此它们始终反映最新的数据库状态，而不是运行开始时的状态。请仅在已记录的步骤内部根据可变的模型列进行分支判断，且当行可能在运行休眠期间发生变化时，优先存储 ID 而非模型。

`handle` 接收 `self` 和 `&Run`，以及任意顺序的 `Inject<T>` 服务或 `Section<T>` 配置节。它返回 `laravel::Result<T>`，其中 `T` 为 `()` 或任意可序列化的输出类型。

`#[workflow]` 接受两个选项：

| 选项 | 说明 |
| --- | --- |
| `name = "users.onboard"` | 为运行持久化的稳定标识符。默认为类型的模块路径 |
| `queue = "workflows"` | 当启动时未设置 `on_queue` 时，运行任务所使用的默认队列 |

正在执行中的运行通过名称解析其工作流实现，因此在没有显式 `name` 的情况下重命名或移动结构体会导致活跃运行变成孤儿。在将工作流部署到生产环境之前，请分配一个稳定的 `name`。

工作流还可以定义一个 `failed` 方法，在运行永久失败时执行一次。它接收 `&laravel::Error` 以及任意 `Inject<T>` 服务或 `Section<T>` 配置节，返回 `()` 或 `laravel::Result<()>`，Laravel 会报告它返回的任何错误。由于 `failed` 是从存储的输入恢复工作流，如果模型字段对应的行已被删除，它不会运行。监听 [`RunFailed`](#events) 可以观察每一次失败：

```rust
use laravel::container::Inject;
use laravel::workflow::{Run, workflow};

#[workflow(name = "orders.checkout")]
impl Checkout {
    async fn handle(self, run: &Run, payments: Inject<Payments>) -> laravel::Result<()> {
        run.step("charge card", payments.charge(self.order_id)).await?;

        Ok(())
    }

    async fn failed(self, error: &laravel::Error, slack: Inject<Slack>) {
        slack.alert(format!("checkout {} failed: {error}", self.order_id)).await;
    }
}
```

<a name="starting-runs"></a>
## 启动运行

`#[workflow]` 会生成一个类似于任务 `dispatch` 的 `start` 方法。await 它会持久化运行、将第一次推进加入队列，并返回 `RunId`：

```rust
use laravel::prelude::*;

use crate::workflows::OnboardUser;

pub async fn store(user: User) -> laravel::Result<Redirect> {
    OnboardUser { user_id: user.id }.start().await?;

    Ok(Redirect::to("/dashboard"))
}
```

你可以将运行的任务路由到特定的队列连接或队列，或延迟其启动时间。启动时选择的连接和队列将在整个运行生命周期内生效：

```rust
use laravel::time::ToSpan;

let run_id = OnboardUser { user_id: user.id }
    .start()
    .on_connection("redis")
    .on_queue("workflows")
    .delay(1.hours())
    .await?;
```

在 `db::transaction` 内部启动工作流会等到事务提交后才启动，并在回滚时丢弃，就像[分发任务](queues.md#database-transactions)一样。Laravel 会捕获当前的[上下文值](context.md)（例如当前租户），并在每次推进时恢复它们。

<a name="starting-a-run-once"></a>
### 仅启动一次运行

重复的表单提交或重复的 Webhook 可能会两次触发同一个工作流。要防止重复运行，请向 `unique` 传入一个唯一键。如果已有活跃运行持有该键，`start` 会返回现有的运行，而不会创建新运行：

```rust
use laravel::prelude::*;
use laravel::workflow::Started;

pub async fn submit(Params(expense_id): Params<i64>) -> laravel::Result<Redirect> {
    let started = ApproveExpense { expense_id }
        .start()
        .unique(format!("expenses.{expense_id}"))
        .await?;

    if let Started::Existing(run_id) = started {
        tracing::info!(%run_id, "the expense is already waiting for approval");
    }

    Ok(Redirect::to("/expenses"))
}
```

唯一启动会返回 `Started::New(run_id)` 或 `Started::Existing(run_id)`。如果你只想获取 `RunId` 而不想匹配变体，请调用 `started.id()`。一旦运行完成、失败或被取消，它就会释放该键，因此在被拒绝后重新提交报销单会启动新的运行。在 `db::transaction` 内部，`start` 返回 `Started::Pending` 并在提交时检查唯一性。

<a name="attributes"></a>
### 属性

属性（Attributes）用于将可搜索的元数据附加到运行上，例如租户或当前阶段。你可以使用 `workflow:list --attribute` 按属性筛选，并通过 `workflow:show` 或 `RunInfo::attributes()` 检查它们。启动运行时设置初始属性：

```rust
let run_id = OnboardUser { user_id: user.id }
    .start()
    .attribute("tenant", "acme")
    .attribute("plan", "pro")
    .await?;
```

你还可以随着工作流推进更新属性，使运维人员无需检查单个步骤即可了解运行的当前阶段。后来的赋值会覆盖同名属性的旧值：

```rust
run.step("charge card", self.charge_card()).await?;
run.set_attribute("phase", "shipping");
```

每当一次推进因休眠、等待、完成或失败而结束时，属性都会被持久化。重放会按相同顺序重新应用它们，而不会产生额外写入。

请保持属性值简短且不含敏感信息，因为它们会在运行的整个生命周期内保留存储。

<a name="deleting-a-runs-data"></a>
### 删除运行数据

工作流运行会保留其输入、步骤输出和最终输出，直到 `workflow:prune` 将其移除。对于处理敏感数据（如银行账户详情）的工作流，请链式调用 `purge_when_finished`，以便在运行完成、失败或被取消后立即擦除这些载荷：

```rust
let run_id = VerifyBankAccount { account_id }
    .start()
    .purge_when_finished()
    .await?;
```

运行仍会保留其 ID、状态、属性以及步骤名称和时间戳，因此 `workflow:list` 和 `workflow:show` 仍会显示它，并在输入位置显示 `<data deleted>`。`RunInfo::purged()` 会返回 `true`，`output()` 会返回 `None`，因此请在步骤内部持久化任何需要保留的工作流输出。已擦除数据的失败运行无法重试。

<a name="steps"></a>
## 步骤

`run.step(name, work)` 会执行一次 `work` 并将其结果持久化在 `name` 下。`work` 可以是任何返回 `laravel::Result<T>`（其中 `T` 可序列化）的 Future，例如工作流结构体上的异步方法或内联异步块：

```rust
let receipt = run.step("charge card", self.charge_card()).await?;

let total = run
    .step("total the order", async {
        let order = Order::find_or_fail(self.order_id).await?;

        order.total().await
    })
    .await?;
```

传入 Future 时不要 await 它。Laravel 仅在该步骤尚未记录时才会 await `work`；在后续推进中，它会立即返回已存储的结果。

步骤名称用于在重放期间识别已记录的结果，出现在 `workflow:show` 中，并允许测试存根（stub）单个步骤。每个步骤名称在同一次运行中必须唯一，因此在循环中调用步骤时请包含用于区分的索引或键：

```rust
for day in [1, 3, 7] {
    run.sleep(day.days()).await?;
    run.step(format!("send reminder {day}"), self.send_reminder(day)).await?;
}
```

<a name="retries-and-timeouts"></a>
### 重试与超时

默认情况下，失败的步骤最多重试三次，退避间隔分别为 10 秒和 1 分钟。Panic 也计为失败尝试。你可以自定义步骤的重试次数、退避计划和超时时间：

```rust
let receipt = run
    .step("charge card", self.charge_card())
    .tries(5)
    .backoff([10.seconds(), 1.minutes(), 10.minutes()])
    .timeout(30.seconds())
    .await?;
```

运行在每次退避延迟期间会挂起，因此不会占用工作进程等待。当 `backoff` 为列表时，最后一个持续时间会用于其余所有重试。

某些外部失败会告知何时重试，例如 API 返回 `Retry-After` 响应头。返回 `workflow::retry_after(when, error)` 可用特定时间跨度或时间戳覆盖步骤的退避时间。该重试仍计入步骤的 `tries` 次数：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::workflow;

#[derive(Debug, thiserror::Error)]
#[error("the CRM is busy")]
struct CrmBusy;

async fn sync_contacts(&self) -> laravel::Result<()> {
    let response = client::post("https://crm.example.com/contacts/sync").await?;

    if response.status() == StatusCode::TOO_MANY_REQUESTS {
        let seconds: i64 = response
            .header("retry-after")
            .and_then(|seconds| seconds.parse().ok())
            .unwrap_or(60);

        return Err(workflow::retry_after(seconds.seconds(), CrmBusy));
    }

    Ok(())
}
```

如果工作进程在步骤完成外部工作后、Laravel 记录其结果前崩溃，该步骤将会再次运行，因此请将步骤设计为幂等的。在步骤内部，`workflow::current_step()` 返回当前活跃的步骤句柄，其 `key()` 在多次重试间确定性地组合了运行 ID 和步骤名称。将 `step.key()` 作为幂等键传给支付网关或外部 API，可防止重复产生副作用：

```rust
use serde_json::json;

async fn charge_card(&self) -> laravel::Result<()> {
    let step = workflow::current_step();

    client::post("https://payments.example.com/charges")
        .header("Idempotency-Key", step.key())
        .json(json!({ "order_id": self.order_id }))
        .await?;

    Ok(())
}
```

你还可以检查 `step.attempt()` 以查看从 1 开始的尝试次数，例如在最后一次重试时调整行为。

<a name="permanent-step-failures"></a>
### 永久性步骤失败

要使步骤立即失败而不重试（例如银行拒绝银行卡扣款），请使用 `workflow::fatal` 包装错误：

```rust
use laravel::workflow;

async fn charge_card(&self) -> laravel::Result<Receipt> {
    self.gateway.charge(self.order_id).await.map_err(workflow::fatal)
}
```

当步骤耗尽重试次数或返回 `fatal` 时，`run.step(..).await` 会解析为包含步骤名称和最终错误的 `workflow::StepFailed` 错误。使用 `?` 传播它会使整个运行失败。在随后的每次重放中，该步骤都会返回那个已记录的错误，因此错误处理和分支行为在重放时完全一致。

你可以用纯 Rust 编写补偿事务（compensating transactions）。例如，旅行预订工作流可以在预订酒店失败时取消航班：

```rust
let flight = run.step("book flight", self.book_flight()).await?;

if let Err(error) = run.step("book hotel", self.book_hotel()).await {
    run.step("cancel flight", self.cancel_flight(&flight)).await?;

    return Err(error);
}
```

`"cancel flight"` 是一个普通的工作流步骤，因此 Laravel 会像 `"book flight"` 和 `"book hotel"` 一样重试并记录它。

<a name="parallel-steps"></a>
### 并行步骤

使用 `task::try_join!` 在当前工作进程上并发运行多个步骤。如果其中一个步骤永久失败，`task::try_join!` 会取消其余步骤并返回该错误：

```rust
use laravel::task;

let (projects, teammates) = task::try_join!(
    run.step("count projects", self.count_projects()),
    run.step("count teammates", self.count_teammates()),
)?;
```

要将工作扇出到多个队列工作进程并等待它们全部完成，请在启动工作流时[声明认领](#early-resumes)完成令牌（以免快速批处理在 `wait_for` 运行前就已完成），分发一个在 `finally` 回调中调用 [`workflow::resume`](#waiting-and-resuming) 传入批处理是否成功的[任务批处理](queues.md#job-batches)，并使用 `run.wait_for` 暂停工作流：

```rust
use laravel::queue::{self, Batch, callback};
use laravel::workflow::{self, Run};

#[callback]
async fn batch_finished(token: String, batch: &Batch) -> laravel::Result<()> {
    workflow::resume(token, batch.failed_jobs() == 0).await?;

    Ok(())
}

// Claim the token before starting so early completions are buffered:
// ImportContacts { import_id, chunks }
//     .start()
//     .claim(format!("imports.{import_id}.done"))
//     .await?;

async fn handle(self, run: &Run) -> laravel::Result<()> {
    let token = format!("imports.{}.done", self.import_id);

    run.step("dispatch batch", async {
        let jobs = self.chunks.iter().cloned().map(|rows| ImportCsv { rows });

        queue::batch(jobs).finally(batch_finished(token.clone())).await?;

        Ok(())
    })
    .await?;

    let succeeded = run.wait_for::<bool>(&token).await?;

    if !succeeded {
        return Err(laravel::Error::msg("one or more import jobs failed"));
    }

    run.step("mark import complete", self.mark_complete()).await?;

    Ok(())
}
```

<a name="rules-for-handle"></a>
## `handle` 的规则

由于 `handle` 在每次推进时都会从头重放，它必须遵循确定性的控制流。Laravel 会尽可能强制执行这些规则，并在违反规则时以描述性错误使运行失败：

- **在步骤内部执行所有 I/O。** 在步骤之外的数据库查询或 HTTP 调用在重放时可能返回不同的结果。如果 `handle` await 了 `&Run` 上的操作以外的任何内容，运行将会失败并报告它最后经过的步骤。
- **仅根据工作流输入以及已记录的步骤、休眠或等待结果进行分支。** 在步骤内部读取当前时间和随机值。`run.id()` 和 `run.started_at()` 在重放之间是确定性的，可以在任何地方安全调用。
- **在同一次运行中保持步骤名称和等待令牌唯一。** 复用步骤名称或等待令牌会导致运行失败，通过两个独立的 `Inbox` 句柄读取同一个收件箱令牌也是如此。
- **避免在步骤周围使用 `task::select!` 和派生任务。** 被取消的分支会在步骤中途停止，并在下一次推进时重新启动。要在一段时间后使等待超时，请在 `wait_for` 上链式调用 `.timeout(..)`，而不要在 `task::select!` 中将其与 `run.sleep` 组合。

<a name="changing-a-workflow-with-runs-in-flight"></a>
### 在运行执行期间修改工作流

由于工作流可能会休眠或等待数天，你经常会在现有运行仍在执行期间部署工作流的更改。当休眠中的运行被唤醒时，Laravel 会运行你新部署的 `handle` 方法，并将每个 `run.step` 调用与该运行已记录的步骤名称进行匹配。这使得添加或移除步骤在大多数情况下是安全的，而重命名步骤或更改已存储的返回类型则需要格外小心：

| 更改 | 对执行中运行的影响 |
| --- | --- |
| 添加步骤 | 到达该位置时运行新步骤 |
| 移除步骤 | 忽略先前记录的结果 |
| 重命名步骤 | 会以新名称再次执行该步骤，因此避免重命名带有副作用的步骤 |
| 更改步骤的输出类型 | 除非已存储的 JSON 仍能反序列化，否则会失败并指出该步骤；请使用 `#[serde(default)]` 和 `#[serde(alias)]` |
| 重写流程 | 引入一个新的工作流结构体，并保留旧结构体直到现有运行全部结束 |

<a name="sleeping"></a>
## 休眠

调用 `run.sleep` 将运行挂起一段时间，或调用 `run.sleep_until` 等待直到特定的 `Timestamp` 或 `ZonedDateTime`。连续的休眠会自动编号，在 `workflow:show` 中显示为 `sleep 1`、`sleep 2` 等，但你也可以使用 `named` 为任何休眠加上标签：

```rust
use laravel::time::ToSpan;

run.sleep(3.days()).await?;

run.sleep(1.hours()).named("trial grace period").await?;

run.sleep_until(self.trial_ends_at).await?;
```

由于休眠是作为延迟队列任务实现的，它们需要支持延迟的队列连接。SQS FIFO 队列不支持延迟，而 `sync` 连接会立即执行任务，在第一次休眠处暂停，直到测试或 `workflow:recover` 推进该运行。

<a name="waiting-and-resuming"></a>
## 等待与恢复

`run.wait_for::<T>(token)` 会挂起运行，直到应用的另一部分通过 `workflow::resume(token, value)` 投递一个值。例如，下面这个工作流会暂停，直到经理批准或拒绝报销单：

```rust
use laravel::workflow::{Run, workflow};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub enum Decision {
    Approved,
    Rejected { reason: String },
}

#[workflow]
impl ApproveExpense {
    async fn handle(self, run: &Run) -> laravel::Result<()> {
        run.step("ask the manager", self.ask_manager()).await?;

        let decision = run
            .wait_for::<Decision>(format!("expenses.{}.decision", self.expense_id))
            .await?;

        match decision {
            Decision::Approved => run.step("pay out", self.pay_out()).await,
            Decision::Rejected { reason } => {
                run.step("notify the employee", self.reject(&reason)).await
            }
        }
    }
}
```

当运行到达 `wait_for` 时，它会认领 `expenses.42.decision` 的所有权，直到运行完成、失败或被取消。在这个示例中，审批邮件链接到一条路由，其处理函数会恢复等待中的运行：

```rust
use laravel::prelude::*;
use laravel::workflow::{self, Resumed};

pub async fn approve(Params(expense_id): Params<i64>) -> laravel::Result<Redirect> {
    let resumed =
        workflow::resume(format!("expenses.{expense_id}.decision"), Decision::Approved).await?;

    if resumed == Resumed::NotFound {
        return Ok(
            Redirect::to("/expenses")
                .with("status", "This expense was already decided."),
        );
    }

    Ok(Redirect::to("/expenses"))
}
```

当有活跃运行拥有该令牌并接收到值时，`workflow::resume` 返回 `Resumed::Delivered`；当没有活跃运行拥有它时返回 `Resumed::NotFound`（不存储任何内容，因此重复点击已决定的报销单不会意外恢复未来的运行）。在 `db::transaction` 内部，`workflow::resume` 会将投递推迟到提交时并返回 `Resumed::Pending`。

等待令牌是一个标识符，而不是密钥。任何能够访问该路由的人都可以恢复运行，因此请使用授权[策略](authorization.md)（例如检查已登录用户是否负责审批该报销单）或[签名 URL](urls.md#signed-urls) 保护它。

由于像 `expenses.42.decision` 这样的按记录令牌总是路由到该报销单当前活跃的任意运行，在旧标签页中打开的审批页面仍可能决定一个较新的运行。如果页面应当仅恢复渲染它的那一次特定运行，请在令牌中包含 `run.id()` 并将该令牌放在表单或链接中传递（或者使用[恢复 URL](#resume-urls)，它会自动为你嵌入令牌）：

```rust
let token = format!("expenses.{}.decision.{}", self.expense_id, run.id());

let decision = run.wait_for::<Decision>(token).await?;
```

同一时间只能有一个活跃运行拥有给定的令牌；如果第二个运行在已被另一个活跃运行拥有的令牌上调用 `wait_for`，第二个运行会失败并指出当前拥有者。请在令牌中包含记录 ID，并在一条记录同一时间只能有一个活跃运行时使用[唯一启动](#starting-a-run-once)。

链式调用 `.timeout(span)` 会将等待的返回类型改为 `Option<T>`，如果在恢复到达前经过了该时长，则产出 `None`：

```rust
let decision = run
    .wait_for::<Decision>(format!("expenses.{}.decision", self.expense_id))
    .timeout(3.days())
    .await?;
```

要在恢复前检查等待中的运行（例如检查其属性），请调用 `workflow::waiting_for(token)`。它会为当前挂起在该令牌上的运行返回 `Some(RunInfo)`，如果没有运行正在等待则返回 `None`（包括已经[认领](#early-resumes)该令牌但尚未到达 `wait_for` 的运行）：

```rust
let waiting = workflow::waiting_for(format!("expenses.{expense_id}.decision")).await?;

if let Some(run) = waiting {
    // Check run.attributes() before resuming...
}
```

<a name="early-resumes"></a>
### 提前恢复

有时恢复请求会在工作流到达 `wait_for` 之前到达。例如，某个步骤可能请求支付网关扣款，而网关的 Webhook 在该步骤完成且工作流推进到 `run.wait_for` 之前就命中了你的应用。由于尚无运行拥有该令牌，`workflow::resume` 会返回 `Resumed::NotFound`。

要为运行缓冲提前到达的恢复请求，请在启动它时认领该令牌。运行会立即拥有该令牌，在到达 `wait_for` 之前发送的任何值都会排队并按顺序投递：

```rust
let run_id = ChargeOrder { order_id }
    .start()
    .claim(format!("orders.{order_id}.charged"))
    .await?;
```

如果另一个活跃运行已经拥有该令牌，启动运行会失败。你可以为运行将要等待的每个令牌链式调用 `claim`。

如果你在启动时不知道令牌，请在 `workflow::resume` 返回 `Resumed::NotFound` 时从 Webhook 处理函数返回非 2xx 状态码，以便服务商在运行进入等待状态后重试。[Webhook URL](#webhook-urls) 会通过响应 `404 Not Found` 自动实现这一点。在自定义路由处理函数中，对结果进行模式匹配：

```rust
use laravel::prelude::*;
use laravel::workflow::{self, Resumed};

pub async fn charged(
    Params(order_id): Params<i64>,
    Json(charge): Json<Charge>,
) -> StatusCode {
    match workflow::resume(format!("orders.{order_id}.charged"), charge).await {
        Ok(Resumed::NotFound) => StatusCode::NOT_FOUND,
        Ok(_) => StatusCode::ACCEPTED,
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR,
    }
}
```

<a name="typed-tokens"></a>
### 类型化令牌

使用字符串令牌时，工作流和恢复它的处理函数是解耦的，没有任何机制阻止处理函数发送错误的类型从而在运行时导致反序列化失败。定义一个返回 `workflow::Token<T>` 的辅助函数，使双方在编译期共享相同的令牌字符串和载荷类型：

```rust
use laravel::workflow::Token;

pub fn decision(expense_id: i64) -> Token<Decision> {
    Token::new(format!("expenses.{expense_id}.decision"))
}
```

工作流随后可以在不指定 turbofish 类型的情况下等待，且处理函数会针对 `Decision` 进行类型检查：

```rust
// In the workflow...
let decided = run.wait_for(decision(self.expense_id)).await?;

// In the route's handler...
workflow::resume(decision(expense_id), Decision::Approved).await?;
```

凡是接受令牌的地方仍然支持普通字符串。`Token<T>` 序列化为其底层字符串，因此你可以将其存储在模型或工作流结构体上。

<a name="resume-urls"></a>
### 恢复 URL

当某条路由仅用于恢复工作流时（就像上面的 `approve` 处理函数），Laravel 可以为你生成两种风格的签名 URL。

`workflow::resume_url(token, value)` 返回一个 `ResumeUrl`，代表嵌入了固定载荷的签名链接（例如邮件中的“Approve”按钮）。`ResumeUrl` 实现了 `Display` 和 `Serialize`，因此你可以调用 `.to_string()` 或将其直接传入可邮寄对象、模板或 JSON 载荷：

```rust
use laravel::mail;
use laravel::time::ToSpan;
use laravel::workflow;

let token = format!("expenses.{}.decision", self.expense_id);

run.step("email the manager", async {
    let approval_url = workflow::resume_url(&token, Decision::Approved)?
        .expires(3.days())
        .to_string();

    mail::to(&self.manager_email)
        .send(ApproveExpenseMail { approval_url })
        .await
})
.await?;

let decision = run.wait_for::<Decision>(&token).await?;
```

<a name="webhook-urls"></a>
#### Webhook URL

`workflow::webhook_url(token)` 生成一个签名的回调 URL，外部服务可以向其 POST JSON 以恢复你的工作流。例如，在下面这个步骤中，我们将已上传收据的 URL 连同签名回调 URL 一起发送给外部收据扫描服务，然后暂停工作流，直到扫描器 POST 回扫描出的总金额（单位为美分）：

```rust
use laravel::http::client;
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
pub struct Scan {
    pub total_cents: i64,
}

let token = format!("expenses.{}.scan", self.expense_id);

run.step("request receipt scan", async {
    let callback_url = workflow::webhook_url(&token)?.to_string();

    client::post("https://scanner.example.com/scans")
        .json(json!({ "receipt_url": self.receipt_url, "callback_url": callback_url }))
        .ensure_successful()
        .await?;

    Ok(())
})
.await?;

let scan = run.wait_for::<Scan>(&token).await?;
```

请求体不是有效 JSON 的 Webhook 请求会收到 `400` 响应，同时运行继续保持等待。默认情况下，工作流会在下一次推进期间将请求体解码为 `T`，如果结构不匹配则会使运行失败。

<a name="customizing-the-resume-response"></a>
#### 自定义响应

默认情况下，Laravel 会自动提供这些 URL 并响应 `202 Accepted`（当没有活跃运行拥有该令牌时响应 `404 Not Found`）。要改为返回自定义视图、JSON 载荷或重定向，请链式调用 `respond` 并传入你的路由处理函数及其参数，同时将该处理函数的最后一个参数设为 `workflow::Resume<T>`：

```rust
use laravel::prelude::*;
use laravel::view::View;
use laravel::workflow::{self, Resume, Resumed};

pub async fn decided(
    Params(expense_id): Params<i64>,
    resume: Resume<Decision>,
) -> View {
    let approved = matches!(resume.value, Decision::Approved);
    let already_decided = resume.outcome == Resumed::NotFound;

    view(
        "expenses.decided",
        data! {
            expense_id => expense_id,
            approved => approved,
            already_decided => already_decided,
        },
    )
}
```

```rust
let approval_url = workflow::resume_url("expenses.42.decision", Decision::Approved)?
    .expires(3.days())
    .respond(expenses::decided, 42)?;
```

提取 `Resume<T>` 会验证签名、在你的处理函数运行前恢复工作流，并提供解码后的载荷。无效或过期的签名会直接返回 `403` 而不调用处理函数。如果没有未完成的运行拥有该令牌（例如用户在运行结束后再次点击该链接），`resume.outcome` 为 `Resumed::NotFound`。未提取 `Resume<T>` 的路由在使用 `respond` 时无法通过编译。路由中间件会提前运行，因此附加 `Authenticate` 可确保只有已登录用户才能恢复运行。

由于签名只能证明该 URL 是由 Laravel 生成的，而不能证明是谁打开了它，因此任何拥有该链接的人（包括自动化的邮件链接扫描器）都可以触发它。对于敏感审批，请使用 `Authenticate` 保护该路由，或链接到一个在表单提交时调用 `workflow::resume` 的确认页面。

<a name="inboxes"></a>
### 收件箱（Inboxes）

`run.wait_for` 等待单个值，而 `run.inbox_for::<T>(token)` 允许工作流随时间推移接收多条消息。每次调用 `next()` 都会挂起运行，直到该令牌上到达另一条消息，并按到达顺序投递消息。

例如，假设一笔大额报销需要两位不同经理的签字批准。下面这个工作流会通知审批人并循环读取传入的 `Vote` 消息：只要有人投反对票就立即拒绝报销，一旦有两位不同的经理投赞成票就批准，如果在投票之间经过了五天则过期：

```rust
use std::collections::HashSet;

use laravel::queue::Queueable;
use laravel::time::ToSpan;
use laravel::workflow::{Run, workflow};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct Vote {
    pub approver_id: i64,
    pub approve: bool,
}

#[derive(Serialize, Deserialize)]
pub enum Outcome {
    Approved,
    Rejected,
    Expired,
}

#[derive(Queueable)]
pub struct ApproveLargeExpense {
    pub expense_id: i64,
}

#[workflow]
impl ApproveLargeExpense {
    async fn handle(self, run: &Run) -> laravel::Result<Outcome> {
        let mut votes = run.inbox_for::<Vote>(format!("expenses.{}.votes", self.expense_id));

        run.step("ask the approvers", self.ask_approvers()).await?;

        let mut approvers = HashSet::new();

        while let Some(vote) = votes.next().timeout(5.days()).await? {
            if !vote.approve {
                return Ok(Outcome::Rejected);
            }

            approvers.insert(vote.approver_id);

            if approvers.len() == 2 {
                return Ok(Outcome::Approved);
            }
        }

        Ok(Outcome::Expired)
    }
}
```

每位审批人的投票都在路由处理函数中通过 `workflow::resume(format!("expenses.{expense_id}.votes"), vote)` 投递。当你的代码 `return` 或 `break`，或者 `.timeout(span)` 到期且 `next()` 返回 `None` 时，循环结束。

一旦某次读取超时，Laravel 会记录该超时，使执行继续正常进行循环之后的任何步骤，即使稍后有迟到的消息到达，重放也会在同一点退出循环。由于超时作用于单次读取，在超时后再次调用 `next()` 会继续监听并接收随后到达的任何消息，而不会跳过它们。

你也可以为收件箱令牌构建[恢复 URL 和 Webhook URL](#resume-urls)。由于每次请求都会追加一条新消息，点击两次链接会发送两张选票，因此请像上面的 `HashSet` 一样按审批人 ID 去重，而不要直接统计原始消息数。

第一次 `next()` 会像 `wait_for` 一样为运行认领该令牌，之后收件箱会投递发送到该令牌的每一条消息，包括在运行忙于执行某一步骤期间到达的消息。要保留首次读取前发送的消息，请在[启动时认领令牌](#early-resumes)。由于消息会在每次推进时重放，单次运行从同一个收件箱最多可读取 1,000 次，超过则会失败。

<a name="inspecting-and-cancelling-runs"></a>
## 检查与取消运行

`workflow::find` 按 ID 加载运行，返回其状态、步骤以及输出或错误。`RunInfo` 实现了 `Serialize`，因此处理函数可以直接将其作为 JSON 返回给进度页面：

```rust
use laravel::prelude::*;
use laravel::workflow::{self, RunId, RunInfo};

pub async fn show(Params(run_id): Params<RunId>) -> laravel::Result<Json<RunInfo>> {
    let run = workflow::find(run_id).await?.or_abort(404)?;

    Ok(Json(run))
}
```

`RunInfo` 提供 `status()`、包含尝试次数和耗时的 `steps()`、`output::<T>()`、`error()`、`attributes()` 和 `waiting_for()`。在等待记录上，`timed_out()` 用于区分超时的等待与已恢复的等待。

调用 `workflow::cancel(run_id)` 可停止活跃运行并分发 `RunCancelled`，与 `workflow:cancel` 命令一致。任何当前正在执行的步骤都会完成，之后不会再启动任何后续步骤。你可以选择性地附加一个原因，它会出现在 `workflow:show`、`RunInfo::error()` 和 `RunCancelled` 事件中：

```rust
workflow::cancel(run_id).reason("the customer closed their account").await?;
```

`RunId` 是一个可直接绑定和解码为 `uuid` 数据库列的 UUID，因此你可以将其存储在模型上，以便日后跟踪或检查运行。在迁移中添加 `table.uuid("onboarding_run_id").nullable()` 列，然后在模型中添加 `RunId` 字段：

```rust
use laravel::model::{model, update};
use laravel::workflow::{self, RunId};

#[model]
pub struct User {
    pub id: i64,
    pub onboarding_run_id: Option<RunId>,
}

// When starting the workflow...
let run_id = OnboardUser { user_id: user.id }.start().await?;

update!(user { onboarding_run_id: Some(run_id) }).await?;

// Later, when inspecting or cancelling the run...
if let Some(run_id) = user.onboarding_run_id {
    let run = workflow::find(run_id).await?;
}
```

<a name="commands"></a>
### 命令

| 命令 | 说明 |
| --- | --- |
| `workflow:list` | 列出运行，最新的排在最前。支持使用 `--status=failed`、`--name=users.onboard` 和 `--attribute tenant=acme` 过滤 |
| `workflow:show {id}` | 显示运行的输入、状态、属性、输出或错误，以及每个步骤的尝试次数、耗时和错误 |
| `workflow:retry {id}` | 从失败的步骤恢复失败运行，同时完整保留先前已记录的步骤并重置该步骤的重试次数 |
| `workflow:cancel {id}` | 取消活跃运行。传入 `--reason="..."` 记录原因 |
| `workflow:recover` | 将休眠、超时、重试或恢复已到期但没有待处理唤醒任务的运行重新加入队列 |
| `workflow:prune` | 移除 24 小时前结束的运行及其步骤和恢复值。使用 `--hours=72` 自定义保留时长 |

向 `workflow:list` 或 `workflow:show {id}` 传入 `--json` 可获得适合脚本和仪表盘的单行 JSON 输出。

不带 ID 调用 `workflow:cancel` 时，会针对匹配 `--status`、`--name` 和 `--attribute` 的未完成运行执行取消，上限由 `--limit` 控制（默认为 50）。除非传入 `--force`，否则它会提示确认：

```shell
laravel workflow:cancel --attribute tenant=acme --reason="the tenant closed their account"
```

由于唤醒是作为延迟队列任务调度的，如果在持久化运行和入队唤醒任务之间工作进程崩溃，或者队列被清空，可能会导致运行滞留。请在 `src/console/mod.rs` 中[调度](scheduling.md) `workflow:recover` 和 `workflow:prune`，以恢复滞留运行并保持工作流表整洁：

```rust
use laravel::schedule::{self, Schedule};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.command("workflow:recover").every_five_minutes();
    schedule.command("workflow:prune").daily();
}
```

<a name="events"></a>
## 事件

Laravel 会从 `laravel::workflow::events` 分发[事件](events.md)：当工作流完成时分发 `RunCompleted`，在永久失败及其 `failed` 钩子运行后分发 `RunFailed`，在运行被取消时分发附带 `reason` 的 `RunCancelled`。失败的运行也会报告给你的错误处理器。运行启动时捕获的任何[上下文值](context.md)（例如当前租户）会在你的[监听器](events.md#defining-listeners)执行前恢复，使日志条目自动包含它们：

```rust
use laravel::event::{Event, listener};
use laravel::workflow::events::RunFailed;

#[listener]
pub async fn log_failed_workflow(event: Event<RunFailed>) {
    tracing::error!(run = %event.run_id, error = %event.error, "A workflow run failed");
}
```

每次运行推进时，Laravel 都会创建一个以工作流命名的[追踪](tracing.md) Span，例如 `workflow users.onboard`。每次步骤尝试都会创建一个子 Span（例如 `step charge card`），记录运行 ID、步骤名称和尝试次数。出错时两个 Span 都会标记为失败，且启动或恢复运行会延续调用方的追踪链路，使触发它的 HTTP 请求与工作流的执行出现在同一条追踪中。

<a name="writing-a-store"></a>
## 编写存储驱动

要在其他后端（如 DynamoDB）中持久化工作流运行，请实现 `laravel::workflow::store::Store`。Laravel 会处理重放编排、步骤重试、序列化和任务分发，因此自定义存储只需处理持久化和原子协调。有四个操作必须是原子的：使用全新的 `Lease` 令牌认领运行租约、将令牌所有权分配给单个活跃运行、对追加到令牌拥有者队列中的值进行编号，以及将等待与待处理的恢复进行匹配。推进期间的每次写入（`record`、`wait`、`stop_waiting`、`set_attributes`、`renew` 和 `release`）都会接收该 `Lease`，如果租约已不再有效，则必须拒绝写入而不修改状态。当没有活跃运行拥有令牌时，`resume` 必须丢弃该值而不是存储它：

```rust
use std::collections::BTreeMap;
use std::time::Duration;

use laravel::time::Timestamp;
use laravel::workflow::RunId;
use laravel::workflow::store::{
    Claim, Created, Delivery, Entry, Filter, Lease, NewRun, Outcome, RunRecord, Store, Waited,
};

#[derive(Debug)]
pub struct DynamoSettings {
    pub table: String,
}

pub struct DynamoStore {
    table: String,
    // DynamoDB client...
}

impl DynamoStore {
    pub async fn connect(table: &str) -> laravel::Result<Self> {
        Ok(Self { table: table.to_owned() })
    }
}

impl Store for DynamoStore {
    async fn create(&self, run: NewRun) -> laravel::Result<Created> {
        // Save the run and claim `run.tokens` unless unique or token conflicts...
        Ok(Created::Saved)
    }

    async fn claim(&self, id: RunId, lease: Duration) -> laravel::Result<Claim> {
        // Acquire the lease with a fresh `Lease` token and return the run...
        Ok(Claim::Ended)
    }

    async fn record(
        &self,
        id: RunId,
        lease: &Lease,
        entry: Entry,
    ) -> laravel::Result<bool> {
        // Upsert the step, sleep, or wait entry while `lease` is active...
        Ok(true)
    }

    async fn wait(
        &self,
        id: RunId,
        lease: &Lease,
        token: &str,
        number: u32,
    ) -> laravel::Result<Waited> {
        // Claim `token`, register the wait, or return a value while `lease` is active...
        Ok(Waited::Waiting)
    }

    async fn stop_waiting(
        &self,
        id: RunId,
        lease: &Lease,
        token: &str,
    ) -> laravel::Result<bool> {
        // Clear the run's wait on `token` after a timeout while `lease` is active...
        Ok(true)
    }

    async fn resume(&self, token: &str, value: String) -> laravel::Result<Delivery> {
        // Append `value` to the token owner's queue, or discard if unowned...
        Ok(Delivery::NotFound)
    }

    async fn waiting(&self, token: &str) -> laravel::Result<Option<RunId>> {
        // Return the ID of the run currently waiting on `token`...
        Ok(None)
    }

    async fn set_attributes(
        &self,
        id: RunId,
        lease: &Lease,
        attributes: BTreeMap<String, String>,
    ) -> laravel::Result<bool> {
        // Replace the run's stored attributes while `lease` is active...
        Ok(true)
    }

    async fn renew(
        &self,
        id: RunId,
        lease: &Lease,
        duration: Duration,
    ) -> laravel::Result<bool> {
        // Extend the run's lease while `lease` is active...
        Ok(true)
    }

    async fn release(
        &self,
        id: RunId,
        lease: &Lease,
        outcome: Outcome,
        now: Timestamp,
    ) -> laravel::Result<bool> {
        // Apply `outcome`, clear the lease, and free tokens while `lease` is active...
        Ok(true)
    }

    async fn find(&self, id: RunId) -> laravel::Result<Option<RunRecord>> {
        // Load a run record by ID...
        Ok(None)
    }

    async fn entries(&self, id: RunId) -> laravel::Result<Vec<Entry>> {
        // Load all recorded entries for the run in order...
        Ok(Vec::new())
    }

    async fn list(&self, filter: Filter) -> laravel::Result<Vec<RunRecord>> {
        // Query runs matching `filter`, newest first...
        Ok(Vec::new())
    }

    async fn cancel(
        &self,
        id: RunId,
        reason: Option<String>,
        now: Timestamp,
    ) -> laravel::Result<bool> {
        // Cancel the run via `RunRecord::cancel` and release its keys...
        Ok(false)
    }

    async fn retry(&self, id: RunId, now: Timestamp) -> laravel::Result<bool> {
        // Reset a failed run to pending at `now` and clear failed entries...
        Ok(false)
    }

    async fn overdue(&self, now: Timestamp) -> laravel::Result<Vec<RunRecord>> {
        // Return runs with an expired `wake_at`, lease, or ready wait...
        Ok(Vec::new())
    }

    async fn prune(&self, before: Timestamp) -> laravel::Result<u64> {
        // Delete runs finished before `before` with their entries and values...
        Ok(0)
    }
}
```

在 `src/app.rs` 或扩展包服务提供者中按名称注册存储驱动：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

impl ServiceProvider for DynamoWorkflowServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.workflow().extend("dynamodb", async |_app, definition| {
            let settings = definition.settings::<DynamoSettings>()?;

            DynamoStore::connect(&settings.table).await
        });
    }
}
```

然后配置一个使用该驱动的存储，并通过 `WORKFLOW_STORE=dynamodb` 选择它：

```rust
// src/config/workflow.rs
use laravel::config::workflow::{StoreConfig, Workflow};
use laravel::config::{self, Env};

#[config::section]
fn workflow(env: &Env) -> Workflow {
    let mut workflow = Workflow::from_env(env);

    workflow.add_store(
        "dynamodb",
        StoreConfig::custom("dynamodb").settings(DynamoSettings { table: "workflows".into() }),
    );

    workflow
}
```

<a name="testing"></a>
## 测试

在测试中，Laravel 默认使用 `memory` 工作流存储和 `sync` 队列连接，因此工作流测试既不需要数据库表，也不需要运行工作进程。

<a name="faking-starts"></a>
### 模拟启动

当测试仅需验证路由处理函数是否启动了某个工作流时，请调用 `workflow::fake()` 记录启动而不保存或执行它们：

```rust
use laravel::testing::prelude::*;
use laravel::workflow;

#[laravel::test]
async fn registering_starts_onboarding(app: Application) {
    let workflows = workflow::fake();

    app.post("/register")
        .json(json!({ "email": "taylor@laravel.com" }))
        .await
        .assert_redirect();

    workflows.assert_started::<OnboardUser>();
    workflows.assert_started_where::<OnboardUser>(|run| run.user_id == 1);
}
```

该模拟对象还提供 `assert_started_times::<T>(count)` 和 `assert_nothing_started()`，并在其句柄被丢弃前保持激活状态。

<a name="running-a-workflow-in-a-test"></a>
### 在测试中运行工作流

`app.workflow(..)` 会启动一次运行并推进它，直到它完成或挂起。随后你可以使用 `app.travel` 推进时钟并调用 `run.advance()`，以模拟工作进程唤醒该运行：

```rust
use laravel::mail;
use laravel::testing::prelude::*;

#[laravel::test]
async fn onboarding_sends_tips_when_user_has_no_projects(
    app: Application,
) -> laravel::Result<()> {
    let mail = mail::fake();
    let user = User::factory().create().await?;

    let run = app.workflow(OnboardUser { user_id: user.id }).await;

    mail.assert_sent::<Welcome>();
    run.assert_sleeping();

    app.travel(3.days());
    run.advance().await;

    mail.assert_sent::<GettingStartedTips>();
    run.assert_completed();

    Ok(())
}
```

返回的运行还提供以下断言：`assert_completed`、`assert_completed_with`、`assert_failed`、`assert_failed_with(message)`、`assert_retrying(name)`、`assert_step_ran(name)`、`assert_step_not_ran(name)` 和 `assert_step_tries(name, count)`。

由于步骤是命名的，你可以在测试中直接存根某个步骤的输出，而无需模拟底层服务：

```rust
let run = app
    .workflow(Checkout { order_id: 1 })
    .with_step("charge card", Receipt { id: "re_1".into() })
    .await;
```

被存根的步骤会以零次尝试记录为已完成，因此 `run.assert_step_tries("charge card", 0)` 可用于验证是否使用了存根。

<a name="testing-waits-and-resumes"></a>
### 测试等待与恢复

当工作流暂停在 `run.wait_for` 或 `run.inbox_for` 时，使用 `run.assert_waiting_for(token)` 断言等待令牌，然后调用 `run.resume(token, value)` 投递载荷并立即推进运行。这两个方法都接受普通字符串或[类型化 `Token<T>`](#typed-tokens)：

```rust
use laravel::testing::prelude::*;

use crate::workflows::approve_expense::{ApproveExpense, Decision, decision};

#[laravel::test]
async fn approved_expenses_are_paid_out(app: Application) -> laravel::Result<()> {
    let token = decision(42);

    let run = app.workflow(ApproveExpense { expense_id: 42 }).await;

    run.assert_waiting_for(&token);

    run.resume(token, Decision::Approved)
        .await
        .assert_step_ran("pay out")
        .assert_completed();

    Ok(())
}
```

对于[收件箱](#inboxes)，按顺序为每条传入消息调用一次 `run.resume`：

```rust
use crate::workflows::approve_large_expense::{ApproveLargeExpense, Outcome, Vote};

let token = "expenses.42.votes";
let run = app.workflow(ApproveLargeExpense { expense_id: 42 }).await;

run.assert_waiting_for(token);

run.resume(token, Vote { approver_id: 1, approve: true })
    .await
    .assert_waiting_for(token);

run.resume(token, Vote { approver_id: 2, approve: true })
    .await
    .assert_completed_with(Outcome::Approved);
```

要测试在运行到达 `wait_for` 之前到达的[提前恢复](#early-resumes)，请在启动测试运行时认领令牌：

```rust
let run = app
    .workflow(ChargeOrder { order_id: 42 })
    .claim("orders.42.charged")
    .await;
```

要测试等待的 `.timeout(..)` 分支，请将时间推进到超时之后并调用 `run.advance()` 而不进行恢复：

```rust
let run = app.workflow(ApproveExpense { expense_id: 42 }).await;

app.travel(4.days());
run.advance().await.assert_completed();
```
