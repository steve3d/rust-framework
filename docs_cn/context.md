# 上下文（Context）

- [简介](#introduction)
- [向上下文添加数据](#adding-to-the-context)
    - [隐藏值](#hidden-values)
- [使用 once 进行记忆化缓存](#memoizing-with-once)
    - [带键的记忆化](#keyed-values)
    - [Once 闭包](#once-closures)
- [派生异步任务](#spawned-tasks)

<a name="introduction"></a>
## 简介

应用处理的每一个请求和控制台命令都运行在各自的上下文（Context）中——这是一个 [Tokio task-local](https://docs.rs/tokio/latest/tokio/macro.task_local.html) 值，保存着应用实例以及属于当前请求或命令的数据。

在应用深层的代码中，函数往往需要读取配置值、生成路由 URL 或解析服务。你无需将应用实例层层传参给每一个可能用到它的函数，只需在任意函数中直接调用 `laravel::config`、`laravel::url::route` 和 `laravel::resolve` 等辅助函数，它们会自动从当前上下文中获取所需信息。

例如，应用中的任意函数都可以直接生成用户的个人主页 URL，而无需接收应用实例参数：

```rust
use crate::http::handlers::users;
use crate::models::User;

pub fn profile_url(user: &User) -> laravel::Result<String> {
    laravel::url::route(users::show, user.id)
}
```

队列任务、[队列监听器](events.md#queued-listeners)以及定时任务也各自运行在独立的上下文中；接收 `Application` 参数的[测试](testing.md#unit-and-application-tests)同样如此。

<a name="adding-to-the-context"></a>
## 向上下文添加数据

在排查日志时，你常常希望知道某条日志来自哪个租户或哪位用户。上下文可以帮你保存这些信息。在该上下文中打印的每一行日志都会自动附带这些值，从而方便你筛选出某个租户请求下的全部日志。[中间件](middleware.md)非常适合用来写入这类上下文数据：

```rust
use laravel::http::{Next, middleware};
use laravel::prelude::*;

#[middleware]
pub async fn identify_tenant(request: Request, next: Next) -> Response {
    // `acme.example.com` 对应 `acme` 租户...
    let tenant = request.host().split('.').next().unwrap_or_default().to_owned();

    laravel::context::add("tenant", tenant);

    next.run(request).await
}
```

对同一个键再次调用 `add` 会覆盖原有的值。在请求后续流程中运行的任何代码都可以通过 `get` 读回该值；若该键不存在，则返回 `None`：

```rust
use laravel::context;

let tenant: Option<String> = context::get("tenant");
```

你也可以使用 `context::has("tenant")` 检查某个键是否存在，或使用 `context::forget("tenant")` 将其移除。

请求结束时，Laravel 会自动清理你在其上下文中添加的所有值。[队列任务](queues.md)在启动时会继承分发它时的上下文数据，因此任务日志也会带有与原请求相同的租户标识。当任务失败时，上报的错误信息同样会附带这些继承的值以及任务自身新添的上下文。若想了解这些值在纯文本或 JSON 日志中的呈现方式，请参阅日志指南中的[添加上下文](logging.md#adding-context)一节。

<a name="hidden-values"></a>
### 隐藏值

对于只供内部代码使用、不希望出现在日志中的值，请使用 `add_hidden`。对应的读取和移除方法分别为 `get_hidden` 与 `forget_hidden`：

```rust
use laravel::context;

context::add_hidden("plan", "pro");

let plan: Option<String> = context::get_hidden("plan");
```

<a name="memoizing-with-once"></a>
## 使用 once 进行记忆化缓存

有时在同一次请求中，多个地方都需要用到同一个计算结果，例如处理器和共享的 Inertia 属性都需要展示同一项统计数量。与其重复查询两次，不如用 `#[laravel::once]` 标记一个异步函数。该函数体在每次请求中只会执行一次，后续调用会直接获得首次结果的克隆副本。你可以把这类函数放在任意模块中，例如与模型放在一起的 `src/models/mod.rs`：

```rust
use crate::models::User;

#[laravel::once]
pub async fn user_count() -> laravel::Result<u64> {
    User::query().count().await
}
```

即使多个调用方同时请求，函数体也只会执行一次。结果仅针对当前请求有效，下一个请求到来时会重新执行函数体。`once` 同样会缓存错误结果，因此查询失败后在当前请求内不会重试，直到下一个请求才会重新尝试。

由于每次调用都会拿到结果的克隆，返回值类型必须实现 `Clone`。如果返回值未实现 `Clone`，或者体积很大（例如从数千行数据生成的报表），可以用 `Arc` 将其包裹返回。这样所有调用方都会共享同一份数据，克隆 `Arc` 只会复制一个指针：

```rust
use std::sync::Arc;

use crate::reports::SalesReport;

#[laravel::once]
pub async fn sales_report() -> laravel::Result<Arc<SalesReport>> {
    Ok(Arc::new(SalesReport::build().await?))
}
```

<a name="keyed-values"></a>
### 带键的记忆化

当函数接收参数时，`once` 会为每组不同的参数分别缓存结果。在同一次请求中调用两次 `find_user(1)` 只会查询一次数据库，而调用 `find_user(2)` 则会执行自己的查询并单独缓存结果：

```rust
use crate::models::User;

#[laravel::once]
pub async fn find_user(id: i64) -> laravel::Result<Option<User>> {
    User::find(id).await
}
```

参数必须是拥有所有权且实现了 `Hash` 的值，例如 `i64` 类型的 ID 或 `String`。例如，应传入 `user.id` 而不是整个 `User`，传入 `slug.to_owned()` 而不是 `&str`。

<a name="once-closures"></a>
### Once 闭包

如果想在函数内部对局部逻辑做记忆化，可以向 `laravel::once` 传入一个闭包，或者向 `laravel::once_for` 传入一个键及接收该键的闭包：

```rust
use crate::models::User;

pub async fn find_user(id: i64) -> laravel::Result<Option<User>> {
    laravel::once_for(id, async |id| User::find(id).await).await
}
```

这类闭包不能捕获外部变量，因此请将计算所依赖的值作为键传入。

<a name="spawned-tasks"></a>
## 派生异步任务

使用 `tokio::spawn` 派生的任务启动时不会带有当前上下文，因为 task-local 值不会自动传递给新任务。在其中调用依赖上下文的辅助函数会触发 panic，并提示如下错误信息：

```text
`laravel::url::to()` can only be used inside the application: while it handles a request or runs a command, in `Application::scope`, or in a task spawned with `laravel::task::spawn`
```

请改用 [`laravel::task::spawn`](tasks.md#spawned-tasks)，它会将当前的上下文和链路追踪 span 一并传递到新任务中：

```rust
use laravel::task;

let handle = task::spawn(async { laravel::url::to("/users") });

let url = handle.await?;
```

派生出的任务共享同一个上下文，因此 `once` 依然只会计算一次，且任务中输出的日志也会自动携带你[添加的上下文数据](#adding-to-the-context)。当你需要并发执行更多操作时，请参阅[并发与任务指南](tasks.md)，了解如何同时运行多个任务，以及如何在后台执行耗时工作而不让用户干等。
