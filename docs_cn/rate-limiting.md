# 速率限制

- [简介](#introduction)
    - [缓存配置](#cache-configuration)
- [对路由进行限流](#throttling-routes)
    - [请求如何计数](#how-requests-are-counted)
    - [多重限制](#several-limits)
    - [所有客户端共用一个限制](#one-limit-for-every-client)
    - [为每个请求动态选择限制](#choosing-a-limit-for-each-request)
    - [响应](#responses)
- [限制你自己的代码](#limiting-your-own-code)
    - [仅计算部分尝试](#counting-only-some-attempts)
    - [在请求之外](#outside-a-request)
- [测试](#testing)

<a name="introduction"></a>
## 简介

速率限制（Rate Limiting）允许你限制某个操作在给定时间窗口内发生的频率。例如，你可以允许每位用户每分钟发送 60 条消息。一旦用户超出该限制，Laravel 会以 `429 Too Many Requests` 响应拒绝后续请求。

速率限制还有助于保护应用免受暴力破解登录尝试的攻击、防止高流量 API 客户端降低其他用户的性能，并使后台任务保持在第三方 API 配额之内。

<a name="cache-configuration"></a>
### 缓存配置

Laravel 在你的默认[缓存存储](cache.md)中跟踪速率限制尝试次数。`memory`、`database` 和 `redis` 存储均支持速率限制。由于 `memory` 存储仅限于单个进程且会在重启时重置，请仅将其用于本地开发和测试。在生产环境中，请使用 `database` 或 `redis` 存储，以便速率限制计数器跨越部署持久化并在所有应用服务器之间共享。

<a name="throttling-routes"></a>
## 对路由进行限流

要限制客户端访问路由的频率，请在路由文件中附加 `Throttle` 中间件。例如，下面这条路由允许每位客户端每分钟最多发送 60 条消息：

```rust
use laravel::http::middleware::Throttle;

pub fn routes(route: &mut Router) {
    route
        .post("/messages", messages::store)
        .middleware(Throttle::per_minute(60));
}
```

除了 `per_minute`，`Throttle` 还提供 `per_second`、`per_hour`、`per_day`，以及接收自定义时间跨度的 `per`（例如 `Throttle::per(100, 5.minutes())`）。你也可以通过 `Throttle::new(limit)` 从 [`Limit`](#limiting-your-own-code) 构造 `Throttle`。

限制不会在窗口结束时一次性全部重置。相反，Laravel 使用[令牌桶（token bucket）](https://en.wikipedia.org/wiki/Token_bucket)算法：客户端可以立即突发用完其额度，然后随时间推移稳定恢复容量。当限制为每分钟 60 次请求时，在几秒内发完 60 次请求的客户端大约在一秒后即可发起下一次请求，之后每秒恢复一次请求额度。

由于 `Throttle` 是标准的[中间件](middleware.md)，你可以将其应用于路由组或中间件栈。要对 API 中的每条路由进行速率限制，请在 `src/app.rs` 中将限流器追加到 `api` 中间件组：

```rust
.with_middleware(|middleware, _| {
    middleware.api(|api| {
        api.append(Throttle::per_minute(60));
    });
})
```

配置了相同限制的路由会为每个客户端共享同一个计数器。例如，向上述 `/messages` 发送了 60 次请求的客户端，同时也会耗尽其在任何其他同样限制为 `per_minute(60)` 的路由上的配额。要将某条路由隔离在自己的计数器下，请为限流器指定一个桶名称（bucket）：

```rust
route
    .post("/uploads", uploads::store)
    .middleware(Throttle::per_minute(60).bucket("uploads"));
```

如果某条路由位于多个各自定义了限流器的路由组内，每个限流器都会评估该请求。要将某条路由排除在继承的限流器之外（例如由监控服务轮询的健康检查端点），请使用 [`without_middleware`](middleware.md#excluding-middleware)：

```rust
route.get("/status", status::show).without_middleware::<Throttle>();
```

<a name="how-requests-are-counted"></a>
### 请求如何计数

限流器会为每个客户端跟踪一个独立的计数器。对于已认证用户，Laravel 以用户 ID 作为计数器键，使他们跨设备和 IP 地址的所有请求共享同一个限制。对于访客，Laravel 以通过你的[受信任代理](middleware.md#trusting-proxies)解析出的 IP 地址作为键。

Laravel 会从 Session 会话或[请求看守器](authentication.md#request-guards)（如 `ApiTokens` 看守器）中解析已认证用户。由于请求看守器在 `Authenticate::via` 内部进行认证，请将 `Throttle` 附加在它之后，以便限流器能够识别用户而不是回退到 IP 地址：

```rust
use laravel::auth::Authenticate;

route
    .get("/api/me", users::me)
    .middleware(Authenticate::via::<ApiTokens>())
    .middleware(Throttle::per_minute(60));
```

<a name="several-limits"></a>
### 多重限制

有时单个时间窗口并不足够。例如，导出路由可能允许每分钟突发 10 次导出，同时将每日总用量限制在 100 次。使用 `and` 链式添加额外限制；只有当请求满足所有限制时才会被放行：

```rust
use laravel::http::middleware::Throttle;
use laravel::rate_limit::Limit;

route
    .prefix("/exports")
    .middleware(Throttle::per_minute(10).and(Limit::per_day(100)))
    .group(|route| {
        // ...
    });
```

<a name="one-limit-for-every-client"></a>
### 所有客户端共用一个限制

有些限制用于全局保护应用而非针对单个用户，例如限制全站每分钟的总注册人数。调用 `global` 即可在所有客户端之间共享一个计数器，并分配一个桶名称以免与其他全局限流器冲突：

```rust
route
    .post("/signups", signups::store)
    .middleware(Throttle::per_minute(1_000).bucket("signups").global());
```

<a name="choosing-a-limit-for-each-request"></a>
### 为每个请求动态选择限制

当合适的限制取决于调用方时（例如为付费套餐提供更高的 API 配额），请编写一个 [`#[middleware]` 函数](middleware.md#defining-middleware)，动态构造 `Throttle` 并委托给其 `handle` 方法。

例如，假设每个 `User` 都属于一个设置了 `api_requests_per_minute` 的 `Team`。下面这个中间件调用 `by` 在已登录用户所在团队的所有成员间共享按团队计算的限制，而对访客回退到较低的按 IP 计算的限制：

```rust
use laravel::auth::Auth;
use laravel::http::middleware::Throttle;
use laravel::http::{Middleware, Next, middleware};
use laravel::prelude::*;

use crate::models::{Team, User};

#[middleware]
pub async fn throttle_api(
    auth: Auth<User>,
    request: Request,
    next: Next,
) -> laravel::Result<Response> {
    match auth.user().await? {
        Some(user) => {
            let team = Team::find_or_fail(user.team_id).await?;

            Throttle::per_minute(team.api_requests_per_minute)
                .by(format!("team:{}", team.id))
                .handle(request, next)
                .await
        }
        None => {
            Throttle::per_minute(10)
                .handle(request, next)
                .await
        }
    }
}
```

`bucket` 命名被计数的功能或路由组，而 `by` 选择计数器跟踪的主体以替代已认证用户或 IP 地址，`global` 则在所有客户端间共享一个计数器。你可以结合使用 `bucket` 和 `by` 为同一个键按功能维护独立计数器，或在团队套餐限额变更时延续其已用配额。

然后将 `throttle_api` 附加到你的路由或路由组：

```rust
use laravel::routing::Router;

use crate::http::middleware::throttle_api;
use crate::http::handlers::projects;

pub fn routes(route: &mut Router) {
    route
        .prefix("/api")
        .middleware(throttle_api)
        .group(|route| {
            route.get("/projects", projects::index);
            route.post("/projects", projects::store);
        });
}
```

<a name="responses"></a>
### 响应

Laravel 会在来自受限流路由的每个响应上包含两个响应头，指明配置的限制和剩余尝试次数：

```text
X-RateLimit-Limit: 60
X-RateLimit-Remaining: 42
```

超出限制的请求绝不会到达你的处理函数。相反，Laravel 会返回 `429 Too Many Requests` 响应，并附带指示客户端在重试前需等待多少秒的 `Retry-After` 响应头。

由于 `429` 响应是由 `TooManyAttempts` [错误](errors.md)生成的，Laravel 会为 API 请求渲染 JSON，为浏览器请求渲染错误页面。要渲染自定义响应（例如显示剩余等待时间的 Inertia 页面），请在 `src/app.rs` 中为 `TooManyAttempts` 注册渲染器。Laravel 仍会自动附加速率限制响应头：

```rust
use laravel::inertia::props;
use laravel::rate_limit::TooManyAttempts;

.with_errors(|errors, _| {
    errors.render(|error: &TooManyAttempts, request, status| {
        let seconds = error.retry_after().as_secs().max(1);

        Some(
            request
                .inertia()?
                .render("Errors/TooManyAttempts", props! { seconds => seconds })
                .with_status(status),
        )
    });
})
```

<a name="limiting-your-own-code"></a>
## 限制你自己的代码

并非所有速率限制都属于整条路由。你可能想在更大的处理函数内部限制用户每分钟只能发送 5 条消息，或在后台任务中节流对第三方 API 的调用。在这些场景下，请直接调用 `laravel::rate_limit` 中的函数。每个函数都接收一个标识受限对象的键字符串，例如 `messages:` 后跟用户 ID。由于每个键跟踪一个计数器，如果你想对同一操作强制执行多个时间窗口，请使用不同的键。

`attempt` 会记录一次尝试并检查它是否在限制之内。它返回一个嵌套的 `Result`：外层 `Result` 报告缓存错误，而内层 `Result` 在允许时返回 `Ok(Quota)`，在被限流时返回 `Err(TooManyAttempts)`。在处理函数中，`??` 会同时解包两层，使被限流的调用产生与 `Throttle` 相同的 `429` 响应：

```rust
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};

pub async fn store(user: Authenticated<User>) -> laravel::Result<Redirect> {
    rate_limit::attempt(&format!("messages:{}", user.id), Limit::per_minute(5)).await??;

    // Send the message...

    Ok(Redirect::back())
}
```

<a name="counting-only-some-attempts"></a>
### 仅计算部分尝试

有时只有失败的尝试才应当计入限制。例如，在登录表单上，你希望限制重复输入错误密码，而不计算成功的登录。调用 `check` 在不递增计数器的情况下检查剩余容量，仅在尝试失败时调用 `hit`，并在成功时调用 `clear` 重置计数器。

下面这个登录处理函数允许每个邮箱地址和 IP 地址每分钟最多失败 5 次，并在用户登录后清除计数器：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::validation::ValidRequest;

#[laravel::input]
#[validate(anyone)]
pub struct Login {
    #[validate(required, email)]
    email: String,
    #[validate(required)]
    password: Password,
}

pub async fn login(auth: Auth<User>, login: ValidRequest<Login>) -> laravel::Result<Redirect> {
    let limit = Limit::per_minute(5);

    let key = format!("login:{}|{}", login.email.to_lowercase(), login.request().ip());

    rate_limit::check(&key, limit).await??;

    if let Err(error) = auth.attempt(&login.email, &login.password).await {
        rate_limit::hit(&key, limit).await?;
        return Err(error);
    }

    rate_limit::clear(&key).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

该处理函数提取 [`ValidRequest`](validation.md#reading-the-request-with-the-input) 而非 `Valid`，以便同时访问已验证的 `Login` 字段以及底层请求上的客户端 IP 地址。

<a name="outside-a-request"></a>
### 在请求之外

在[队列任务](queues.md)内部，使用 `??` 传播 `TooManyAttempts` 会自动将任务重新释放回队列等待速率限制允许其运行，而不会使任务失败。例如，下面这个任务遵循邮件服务商每秒 14 封的发送限制：

```rust
use laravel::prelude::*;
use laravel::queue::{Queueable, job};
use laravel::rate_limit::{self, Limit};

#[derive(Queueable)]
pub struct SendNewsletter {
    pub user_id: i64,
}

#[job(retry_for = 1.hours())]
impl SendNewsletter {
    async fn handle(self) -> laravel::Result<()> {
        rate_limit::attempt("newsletter", Limit::per_second(14)).await??;

        // Send the newsletter...

        Ok(())
    }
}
```

由于受速率限制的任务在运行前可能会被释放回队列多次，请配置 `retry_for` 而不是固定的 `tries` 次数。如果下一个可用时间槽超出了任务的 `retry_for` 窗口，Laravel 会立即以 `TooManyAttempts` 使任务失败，而不会让它继续等待。若要在允许释放的同时限制真正的错误次数，请像[限制错误](queues.md#limiting-errors)中所述那样配置 `max_errors`。

如果你想在任务触及速率限制时执行自定义行为（例如删除任务），请对内层结果进行模式匹配而不是使用 `??`：

```rust
use laravel::queue::Attempt;

async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
    match rate_limit::attempt("newsletter", Limit::per_second(14)).await? {
        Ok(_) => {
            // Send the newsletter...
        }
        Err(_) => attempt.delete(),
    }

    Ok(())
}
```

<a name="testing"></a>
## 测试

每个测试都使用隔离的应用和内存缓存运行，因此速率限制计数器绝不会在测试之间泄露。要验证限制是否随时间推移而恢复，请使用[时间旅行](testing.md#time-travel)推进时间，而不要休眠等待：

```rust
use laravel::rate_limit::TooManyAttempts;
use laravel::testing::prelude::*;

#[laravel::test]
async fn messages_are_throttled(app: Application) {
    for _ in 0..60 {
        app.post("/messages").await.assert_ok();
    }

    app.post("/messages")
        .await
        .assert_status(429)
        .assert_header("x-ratelimit-remaining", "0")
        .assert_error::<TooManyAttempts>();

    app.travel(2.minutes());

    app.post("/messages").await.assert_ok();
}
```

测试请求默认来自 `127.0.0.1`。使用 `with_ip` 模拟多个访客客户端，或使用 `acting_as` 测试按用户计算的限制：

```rust
app.post("/messages").with_ip([203, 0, 113, 7]).await.assert_ok();

app.post("/messages").acting_as(&user).await.assert_ok();
```
