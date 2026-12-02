# 事件

- [简介](#introduction)
- [定义事件](#defining-events)
- [定义监听器](#defining-listeners)
    - [自动发现带标签的监听器](#discovering-tagged-listeners)
    - [手动注册监听器](#registering-listeners)
- [分发事件](#dispatching-events)
    - [失败处理](#failures-and-cancellation)
    - [后台分发](#background-dispatch)
- [队列监听器](#queued-listeners)
    - [队列选项](#queue-options)
    - [监听器结构体](#listener-structs)
    - [防抖监听器](#debouncing-listeners)
- [数据库事务](#database-transactions)
    - [在事务内部运行监听器](#running-listeners-in-the-transaction)
- [测试事件](#testing-events)
    - [仅模拟选定事件](#faking-selected-events)
    - [测试监听器](#testing-a-listener)
    - [测试队列监听器](#testing-queued-listeners)

<a name="introduction"></a>
## 简介

事件为解耦应用的不同部分提供了一种简洁的方式，使单个操作可以触发多个副作用。当客户下单时，你可能需要发送回执邮件、记录审计日志并通知仓库。与其让下单逻辑随着每一个新步骤不断膨胀，不如分发一个 `OrderPlaced` 事件，让独立的监听器去响应它。

事件是一个普通的 Rust 结构体，而监听器是一个带有 `#[listener]` 标记的异步函数。Laravel 会在应用启动时自动发现你的监听器，因此无需手动注册。模型在创建、更新或删除时也会分发[模型事件](models.md#events)，而[广播](broadcasting.md)则允许你通过 WebSockets 将事件推送到浏览器。

<a name="defining-events"></a>
## 定义事件

事件是一个派生了 `Event` 的结构体。新建应用将事件保存在 `src/events/` 目录下：

```rust
use laravel::event::Event;

#[derive(Event)]
pub struct OrderPlaced {
    pub order_id: i64,
    pub email: String,
    pub total: i64,
}
```

事件存储拥有所有权的值（例如使用 `String` 而不是 `&str`），因此请克隆或复制监听器所需的任何数据，而不要从请求中借用。

<a name="defining-listeners"></a>
## 定义监听器

监听器是一个带有 `#[listener]` 注解的异步函数。它的第一个参数是 `Event<T>`（可解引用为你的事件结构体），并返回 `()` 或 `laravel::Result<()>`。新建应用将监听器保存在 `src/listeners/` 目录下。例如，下面这个监听器发送一封 `OrderReceipt` [可邮寄对象](mail.md#writing-mailables)：

```rust
use laravel::event::{Event, listener};
use laravel::mail;

use crate::events::OrderPlaced;
use crate::mail::OrderReceipt;

#[listener]
pub async fn send_receipt(event: Event<OrderPlaced>) -> laravel::Result<()> {
    mail::to(&event.email)
        .send(OrderReceipt {
            order_id: event.order_id,
        })
        .await?;

    Ok(())
}
```

与 HTTP 处理函数一样，监听器可以在事件参数之后按任意顺序接收通过 `Inject<T>` 注入的[服务](container.md)和通过 `Section<T>` 注入的[配置节](configuration.md#your-own-config-sections)。

<a name="discovering-tagged-listeners"></a>
### 自动发现带标签的监听器

Laravel 会自动发现应用 `app` 库 crate 中的 `#[listener]` 函数。你可以将它们放在任意模块中，只要 `src/lib.rs` 声明了该模块以便将其编译即可。新建应用会声明 `pub mod listeners` 并将监听器标记为 `pub`，以便测试可以直接引用它们。

扩展包可以在其服务提供者的 `register` 方法中启用监听器自动发现：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.events().discover(env!("CARGO_CRATE_NAME"));
}
```

如果你的应用库 crate 名称不是 `app`，请在 `src/app.rs` 的 `with_events` 中调用 `events.discover(env!("CARGO_CRATE_NAME"))`。

<a name="registering-listeners"></a>
### 手动注册监听器

要在不使用 `#[listener]` 的情况下注册监听器（例如内联闭包或定义在其他 crate 中的函数），请在 `src/app.rs` 的 `with_events` 中调用 `events.listen`。Laravel 会根据监听器的第一个参数推断事件类型：

```rust
use laravel::event::Event;

Application::configure()
    .with_events(|events, _config| {
        events.listen(async |event: Event<OrderPlaced>| {
            tracing::info!(order_id = event.order_id, "Order placed");
        });
    })
```

扩展包可以在其服务提供者的 `register` 方法中使用 `app.events().listen(..)` 手动注册监听器。

> [!WARNING]
> 不要同时将带有 `#[listener]` 的函数传给 `events.listen`，否则每次分发时它都会运行两次。

<a name="dispatching-events"></a>
## 分发事件

在事件实例上调用 `dispatch` 即可通知其监听器。例如，给定一个 `Order` [模型](models.md)，以下函数创建订单并分发 `OrderPlaced`：

```rust
use laravel::model::create;

use crate::events::OrderPlaced;
use crate::models::{Order, User};

pub async fn place_order(user: &User, total: i64) -> laravel::Result<Order> {
    let order = create!(Order {
        user_id: user.id,
        total,
    })
    .await?;

    OrderPlaced {
        order_id: order.id,
        email: user.email.clone(),
        total,
    }
    .dispatch()
    .await?;

    Ok(order)
}
```

`dispatch` 会按顺序调用该事件的监听器，并在所有监听器完成后返回。

<a name="failures-and-cancellation"></a>
### 失败处理

如果某个监听器返回错误，其余监听器将被跳过，且 `dispatch` 会返回该错误。处理函数若使用 `?` 传播该错误，则会返回[错误响应](errors.md)。为了防止失败的监听器导致整个请求失败，请报告错误而不是返回它：

```rust
let event = OrderPlaced {
    order_id: order.id,
    email: user.email.clone(),
    total,
};

if let Err(error) = event.dispatch().await {
    laravel::report(error);
}
```

在[数据库事务](#database-transactions)内部，监听器会在事务提交后运行，因此监听器错误将改由 `db::transaction` 返回。

<a name="background-dispatch"></a>
### 后台分发

当请求不需要等待监听器完成时，请调用 `dispatch_background`。它会在当前进程内的后台任务中启动监听器，并立即返回而无需 `.await`：

```rust
OrderPlaced {
    order_id: order.id,
    email: user.email.clone(),
    total,
}
.dispatch_background()?;
```

由于没有调用方 await 该任务，Laravel 会自动[报告](errors.md)任何监听器错误。在[数据库事务](#database-transactions)内部，后台任务仅在事务提交后才启动，若事务回滚则会将其丢弃。在优雅关闭期间，服务器会等待正在进行的后台事件完成，最长等待 `SERVER_SHUTDOWN_TIMEOUT`。

> [!WARNING]
> 后台事件仅保存在内存中且不会重试，因此崩溃或重启可能会导致其丢失。对于必须可靠完成的工作，请使用[队列监听器](#queued-listeners)。

<a name="queued-listeners"></a>
## 队列监听器

当监听器执行发送邮件或调用第三方 API 等慢速操作时，请使用 `#[listener(queued)]` 将其放到[队列](queues.md)上运行。由于队列会序列化事件直到工作进程处理它，因此该事件还必须派生 `Queueable`：

```rust
use laravel::event::{Event, listener};
use laravel::mail;
use laravel::queue::Queueable;

use crate::mail::OrderReceipt;

#[derive(Event, Queueable)]
pub struct OrderPlaced {
    pub order_id: i64,
    pub email: String,
    pub total: i64,
}

#[listener(queued)]
pub async fn send_receipt(event: Event<OrderPlaced>) -> laravel::Result<()> {
    mail::to(&event.email)
        .send(OrderReceipt {
            order_id: event.order_id,
        })
        .await?;

    Ok(())
}
```

现在分发该事件会推送一个包含该事件的任务，由[队列工作进程](queues.md#running-the-worker)异步执行该监听器，而任何非队列监听器仍会内联运行。在数据库事务内部，与任何[队列任务](queues.md#database-transactions)一样，只有当事务提交后才会推送该任务。

队列监听器的行为与[任务](queues.md#inside-a-job)类似。在 `Event<T>` 之后，它们可以接收 `Inject<T>` 服务、`Section<T>` 配置节以及用于释放、删除或使任务失败的 `&Attempt`。事件字段也可以包含[模型](queues.md#models-in-jobs)，工作进程会在调用监听器前从数据库重新加载它们。如果届时某条模型记录已被删除，工作进程会直接删除该任务而不调用监听器，除非监听器设置了 `fail_when_missing_models` 选项。

<a name="queue-options"></a>
### 队列选项

`#[listener(queued, ..)]` 支持所有 [`#[job]` 选项](queues.md#job-options)（如 `queue`、`tries`、`backoff` 和 `timeout`），以及 `connection` 和 `delay`：

```rust
#[listener(
    queued,
    connection = "redis",
    queue = "emails",
    delay = 10.minutes(),
    tries = 3,
    backoff = 1.minutes(),
)]
pub async fn send_receipt(event: Event<OrderPlaced>) -> laravel::Result<()> {
    // Email the receipt...
    todo!()
}
```

Laravel 使用监听器的模块路径来标识队列任务，例如 `app::listeners::send_receipt`。在重命名或移动可能仍有队列任务正在执行中的监听器之前，请通过设置 `name = "app::listeners::send_receipt"` 来保持兼容性。

<a name="listener-structs"></a>
### 监听器结构体

当队列监听器除了 `handle` 之外还需要额外钩子时，请将 `#[listener(queued)]` 放在单元结构体的 `impl` 块上。实现一个异步 `handle` 函数以及以下任意可选钩子（均不接收 `self`）：

| 函数 | 参数 | 用途 |
| --- | --- | --- |
| `handle` | `Event<T>`，以及服务、配置节和 `&Attempt` | 在工作进程上执行监听器。 |
| `failed` | `Event<T>`、`&laravel::Error`，以及服务、配置节和 `&Attempt` | 当任务[永久失败](queues.md#handling-failures)时进行清理。 |
| `should_queue` | `&T` | 返回 `false` 以跳过为该事件将监听器加入队列。 |
| `middleware` | `&T` | 返回包装该监听器的[任务中间件](queues.md#job-middleware)。 |
| `debounce_id` | `&T` | 对[防抖](#debouncing-listeners)监听器运行进行分组。 |

例如，下面这个监听器会为满 50 美元（`total` 单位为美分）的订单奖励礼品卡，并在所有重试失败时记录警告：

```rust
use laravel::event::{Event, listener};
use laravel::model::create;

use crate::events::OrderPlaced;
use crate::models::GiftCard;

pub struct RewardGiftCard;

#[listener(queued, queue = "rewards", tries = 3)]
impl RewardGiftCard {
    fn should_queue(event: &OrderPlaced) -> bool {
        event.total >= 5000
    }

    async fn handle(event: Event<OrderPlaced>) -> laravel::Result<()> {
        create!(GiftCard {
            order_id: event.order_id,
            amount: 500,
        })
        .await?;

        Ok(())
    }

    async fn failed(event: Event<OrderPlaced>, error: &laravel::Error) {
        tracing::warn!(
            order_id = event.order_id,
            %error,
            "Couldn't reward a gift card",
        );
    }
}
```

`should_queue` 在任务推送前运行，因此被跳过的监听器永远不会触及队列。

<a name="debouncing-listeners"></a>
### 防抖监听器

当某个事件在短时间内连续触发多次时，你可能只想处理最后一次。例如，用户在一分钟内保存五次个人资料，应当只收到一封确认邮件，而不是五封。使用 `debounce_for` 和用于分组相关事件的 `debounce_id` 来监听 [`Updated<User>`](models.md#events) 模型事件：

```rust
use laravel::event::{Event, listener};
use laravel::mail;
use laravel::model::Updated;

use crate::mail::ProfileUpdated;
use crate::models::User;

pub struct SendProfileUpdatedEmail;

#[listener(queued, debounce_for = 1.minutes())]
impl SendProfileUpdatedEmail {
    fn debounce_id(event: &Updated<User>) -> i64 {
        event.model.id
    }

    async fn handle(event: Event<Updated<User>>) -> laravel::Result<()> {
        mail::to(&event.model.email)
            .send(ProfileUpdated {
                user: event.model.clone(),
            })
            .await?;

        Ok(())
    }
}
```

现在每位用户会在最后一次更新的一分钟后收到一封邮件。如果不设置 `debounce_id`，所有 `Updated<User>` 事件都会跨所有用户共享同一个防抖键。为确保用户持续不断保存时监听器最终仍会运行，请使用 `max_wait` 限制最长等待时间，例如 `#[listener(queued, debounce_for = 1.minutes(), max_wait = 5.minutes())]`。

防抖任务保存在你的默认[缓存](cache.md)存储中，因此在多台服务器上运行时请使用 `database` 或 `redis` 等共享存储。你可以在[防抖任务](queues.md#debounced-jobs)文档中了解更多防抖选项。

<a name="database-transactions"></a>
## 数据库事务

在[数据库事务](database.md#transactions)内分发的事件会等到最外层事务提交后才运行其监听器。如果事务回滚，待处理的事件会被丢弃，从而确保监听器绝不会发送回执或读取未提交的行。在事务之外，`dispatch` 会立即运行监听器。[队列任务](queues.md#database-transactions)和[广播](broadcasting.md#delivery-and-transactions)同样会等待事务提交。

例如，下面这个版本的 `place_order` 会以原子方式保存订单及其付款记录，并且仅在两者都提交后才分发 `OrderPlaced`：

```rust
use laravel::db;
use laravel::model::create;

use crate::events::OrderPlaced;
use crate::models::{Order, Payment, User};

pub async fn place_order(user: &User, total: i64) -> laravel::Result<Order> {
    let order = db::transaction(async |_| {
        let order = create!(Order {
            user_id: user.id,
            total,
        })
        .await?;

        create!(Payment {
            order_id: order.id,
            amount: total,
        })
        .await?;

        OrderPlaced {
            order_id: order.id,
            email: user.email.clone(),
            total,
        }
        .dispatch()
        .await?;

        Ok(order)
    })
    .await?;

    Ok(order)
}
```

在事务内部，`dispatch` 会立即返回 `Ok` 并将执行推迟到提交之后。如果延迟执行的监听器在提交后失败，`db::transaction` 会返回 `AfterCommitError`，而数据库更改仍保持已提交状态。由于订单已经保存，请避免重试该事务。你可以在[数据库事务](database.md#after-commit-work-from-business-logic)文档中了解更多处理提交后失败的方法。

<a name="running-listeners-in-the-transaction"></a>
### 在事务内部运行监听器

有些监听器必须参与事务本身，例如预留库存应当与订单一同成功或回滚。使用 `#[listener(at_dispatch)]` 注解这些监听器，使其在调用 `dispatch` 时立即运行，而不是等待提交：

```rust
use laravel::event::{Event, listener};
use laravel::model::create;

use crate::events::OrderPlaced;
use crate::models::Reservation;

#[listener(at_dispatch)]
pub async fn reserve_stock(event: Event<OrderPlaced>) -> laravel::Result<()> {
    create!(Reservation {
        order_id: event.order_id,
    })
    .await?;

    Ok(())
}
```

由于 `dispatch` 会在返回前运行 `at_dispatch` 监听器，因此它们的数据库写入会随外层事务一起提交或回滚，而通过 `?` 传播错误则会使事务回滚。该事件的所有其他监听器仍会等待提交。请保持 `at_dispatch` 监听器快速执行，因为事务在它们执行期间会一直持有行锁。

要让某个事件的所有监听器都在分发时运行，请使用 `#[event(at_dispatch)]` 标记该事件结构体。在 `with_events` 中手动注册监听器时，请调用 `events.listen_at_dispatch(reserve_stock)`。

<a name="testing-events"></a>
## 测试事件

测试分发事件的代码时，通常需要断言预期的事件已被分发，同时将监听器分开单独测试。调用 `event::fake()` 可以在不执行监听器的情况下记录已分发的事件，然后在返回的模拟对象上运行断言：

```rust
use laravel::event;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::events::OrderPlaced;
use app::models::User;

#[laravel::test]
async fn placing_an_order_dispatches_an_event(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@example.com",
        password: "password",
    })
    .await?;

    let events = event::fake();

    app.post("/orders")
        .acting_as(&user)
        .json(json!({ "total": 2500 }))
        .await
        .assert_created();

    events.assert_dispatched::<OrderPlaced>();

    events.assert_dispatched_where::<OrderPlaced>(|event| {
        event.email == "taylor@example.com" && event.total == 2500
    });

    events.assert_dispatched_times::<OrderPlaced>(1);

    Ok(())
}
```

你还可以调用 `assert_not_dispatched::<T>()`、`assert_not_dispatched_where` 和 `assert_nothing_dispatched()`。要直接检查已记录的事件，`events.dispatched::<OrderPlaced>()` 会按分发顺序返回它们。

该模拟对象在其句柄的生命周期内保持有效；丢弃句柄会恢复正常的事件分发。每个测试应用都维护一个隔离的模拟对象，因此并发测试绝不会看到彼此的事件。

<a name="faking-selected-events"></a>
### 仅模拟选定事件

要仅模拟特定事件而允许其他所有事件正常运行其监听器，请在测试应用之前链式调用 `.only::<T>()`：

```rust
let events = event::fake()
    .only::<OrderPlaced>()
    .only::<OrderCancelled>();
```

要模拟除特定事件之外的所有事件，请链式调用 `.except::<T>()`，例如 `event::fake().except::<OrderShipped>()`。

<a name="testing-a-listener"></a>
### 测试监听器

要独立测试单个监听器而不运行同一事件的其他监听器，请将监听器和事件实例传给 `app.listener`。监听器会正常解析其注入的服务，因此[替换的模拟对象](testing.md#swapping-services)以及[邮件模拟](mail.md#testing)等辅助工具都能按预期工作：

```rust
use laravel::mail;
use laravel::testing::prelude::*;

use app::events::OrderPlaced;
use app::listeners::send_receipt;
use app::mail::OrderReceipt;

#[laravel::test]
async fn customers_get_a_receipt(app: Application) -> laravel::Result<()> {
    let mail = mail::fake();

    app.listener(
        send_receipt,
        OrderPlaced {
            order_id: 42,
            email: "taylor@example.com".into(),
            total: 2500,
        },
    )
    .await?;

    mail.assert_sent_where::<OrderReceipt>(|email| email.has_to("taylor@example.com"));

    Ok(())
}
```

`app.listener` 会返回监听器产生的任何错误。对于队列监听器，`app.listener` 会将其任务推送到队列；由于测试默认使用 `sync` 队列连接（即使监听器指定了自定义 `connection`），因此任务会在 `app.listener` 返回前执行完毕。

<a name="testing-queued-listeners"></a>
### 测试队列监听器

队列监听器会推送一个解引用为该事件的 `Queued<L>` 任务。要验证分发事件是否将监听器加入了队列，请使用[队列模拟](queues.md#faking-the-queue)：

```rust
use laravel::event::Queued;
use laravel::model::create;
use laravel::queue;
use laravel::testing::prelude::*;
use serde_json::json;

use app::listeners::send_receipt;
use app::models::User;

#[laravel::test]
async fn placing_an_order_queues_the_receipt(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@example.com",
        password: "password",
    })
    .await?;

    let queue = queue::fake();

    app.post("/orders")
        .acting_as(&user)
        .json(json!({ "total": 2500 }))
        .await
        .assert_created();

    queue.assert_pushed_where::<Queued<send_receipt>>(|job| {
        job.email == "taylor@example.com" && job.queue() == "emails"
    });

    Ok(())
}
```

由于 `event::fake()` 会阻止监听器运行，因此两者同时启用时不会有任何内容到达队列。测试队列监听器时请单独使用 `queue::fake()`。

要测试单次任务尝试的行为（例如释放回队列或失败），请使用 [`app.job`](queues.md#testing-a-job) 直接运行队列监听器任务：

```rust
app.job(Queued::<send_receipt>::new(OrderPlaced {
    order_id: 42,
    email: "taylor@example.com".into(),
    total: 2500,
}))
.await
.assert_succeeded();
```
