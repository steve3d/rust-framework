# 中间件

- [简介](#introduction)
- [定义中间件](#defining-middleware)
    - [中间件参数提取](#middleware-arguments)
    - [中间件与响应](#middleware-and-responses)
- [注册中间件](#registering-middleware)
    - [全局中间件](#global-middleware)
    - [为路由分配中间件](#assigning-middleware-to-routes)
    - [中间件组](#middleware-groups)
    - [排除中间件](#excluding-middleware)
    - [执行顺序](#ordering)
- [中间件自定义参数](#middleware-parameters)
- [Laravel 默认中间件](#laravels-default-middleware)
    - [自定义默认中间件](#customizing-the-defaults)
    - [信任代理](#trusting-proxies)
    - [信任主机](#trusting-hosts)
    - [安全响应头](#security-headers)
- [请求限制](#limits)
    - [请求体大小](#body-size)
    - [超时时间](#timeouts)
- [限流](#rate-limiting)
- [缓存响应头](#cache-headers)
- [Tower Layers](#tower-layers)

<a name="introduction"></a>
## 简介

中间件（Middleware）提供了一种便捷的机制来检查并过滤进入应用的 HTTP 请求。例如，Laravel 内置了一个中间件用于验证用户是否已登录：如果未登录，中间件会将用户重定向到登录页面；如果已登录，则放行请求继续流向你的处理器。

除了用户认证，你还可以为各种场景编写自己的中间件。例如，日志中间件可以记录应用收到的每个请求，另一个中间件可以为每个响应添加特定的响应头。Laravel 自带了多个内置中间件，例如开启 Session 会话的中间件以及防止表单遭受跨站请求伪造（CSRF）攻击的中间件。自定义中间件通常存放在应用的 `src/http/middleware` 目录中。

<a name="defining-middleware"></a>
## 定义中间件

中间件是一个标注了 `#[middleware]` 的异步函数。它接收 `request` 以及用于将请求继续传递给应用后续流程的 `next`，并返回一个响应。你可以将中间件存放在 `src/http/middleware` 中。例如，下面这个中间件仅在请求携带了正确的 API 令牌时才放行：

```rust
use laravel::http::{Next, Request, Response, middleware};

#[middleware]
pub async fn ensure_token_is_valid(request: Request, next: Next) -> laravel::Result<Response> {
    if request.header("x-api-token") != Some("my-secret-token") {
        laravel::abort!(403);
    }

    Ok(next.run(request).await)
}
```

如果令牌不匹配，中间件会直接以 `403` [错误页面](errors.md)中止请求；否则调用 `next.run(request)` 将请求继续向应用深处传递，并返回得到的响应。不会失败的中间件可以直接返回 `Response`，而无需包装在 `laravel::Result<Response>` 中。

> [!NOTE]
> 上述示例仅读取了请求头。Laravel 不会主动读取请求体，直到有代码真正需要它，因此需要读取表单或 JSON 输入的中间件必须先加载请求体。详情请参阅请求指南中的[在中间件中读取输入](requests.md#input-in-middleware)一节。

<a name="middleware-arguments"></a>
### 中间件参数提取

中间件可以像处理器一样通过参数提取所需内容，例如[服务](container.md)、[配置段](configuration.md#your-own-config-sections)、[路由参数](routing.md#route-parameters)或当前登录用户。请将这些参数放在 `request` 之前。例如，下面这个中间件会记录发起每次请求的用户：

```rust
use laravel::auth::Auth;
use laravel::http::{Next, Request, Response, middleware};

#[middleware]
pub async fn log_user(
    auth: Auth<User>,
    request: Request,
    next: Next,
) -> laravel::Result<Response> {
    if let Some(user) = auth.user().await? {
        tracing::info!(user.id = user.id, path = request.path(), "Handling request");
    }

    Ok(next.run(request).await)
}
```

请注意，`log_user` 只有在 Session 启动后才能找到当前登录用户，而全局中间件是在 Session 启动之前运行的。因此，请勿将此类中间件注册为全局中间件，而应挂载到具体路由上或添加到 `web` 中间件组中。

<a name="middleware-and-responses"></a>
### 中间件与响应

有些中间件会在处理器执行完之后才处理响应，例如为每个响应添加响应头。写在 `next.run` 之前的代码会在处理器之前执行，写在 `next.run` 之后的代码则会在响应生成后执行。例如，下面这个中间件统计请求耗时，并在响应中加上 `Server-Timing` 响应头：

```rust
use std::time::Instant;

use laravel::http::{Next, Request, Response, middleware};

#[middleware]
pub async fn add_server_timing(request: Request, next: Next) -> Response {
    let started = Instant::now();

    let response = next.run(request).await;

    response.with_header("server-timing", format!("app;dur={}", started.elapsed().as_millis()))
}
```

<a name="registering-middleware"></a>
## 注册中间件

<a name="global-middleware"></a>
### 全局中间件

如果你希望某个中间件（如上面的 `add_server_timing`）在应用的每一次 HTTP 请求中都运行，请在 `src/app.rs` 中将其追加到全局中间件列表中：

```rust
use crate::http::middleware::add_server_timing;

Application::configure()
    .with_middleware(|middleware, _| {
        middleware.append(add_server_timing);
    })
```

`append` 会将中间件添加到全局中间件栈的末尾，`prepend` 则添加到最前面。闭包的第二个参数是应用配置，因此你可以仅在特定环境下启用某个中间件。例如，仅在开启调试模式时添加耗时统计头：

```rust
.with_middleware(|middleware, config| {
    if config.app.debug {
        middleware.append(add_server_timing);
    }
})
```

<a name="assigning-middleware-to-routes"></a>
### 为路由分配中间件

大多数中间件只需作用于特定路由而非全部路由。要在路由或[路由组](routing.md#route-groups)上挂载中间件，请在路由文件中调用 `middleware`：

```rust
use laravel::auth::Authenticate;

route.get("/profile", profile::show).middleware(Authenticate);

route.middleware(Authenticate).group(|route| {
    route.get("/settings", settings::show);
});
```

如需一次性分配多个中间件，可以传入一个元组。Laravel 会按你列出的顺序依次执行它们，因此下面的例子中，`Authenticate` 会先确保用户已登录，然后 `RequireVerifiedEmail` 再检查邮箱是否已验证：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};

route.get("/billing", billing::show).middleware((Authenticate, RequireVerifiedEmail));
```

<a name="middleware-groups"></a>
### 中间件组

当多条路由共享同一组中间件时（例如所有账单页面都需要已登录且邮箱已验证的用户），可以将这些中间件打包为一个 `MiddlewareGroup`。在函数中构建好中间件组后，就可以像挂载单个中间件一样挂载到路由上：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};
use laravel::http::MiddlewareGroup;

pub fn verified() -> MiddlewareGroup {
    MiddlewareGroup::new().with(Authenticate).with(RequireVerifiedEmail)
}

pub fn routes(route: &mut Router) {
    route.prefix("/billing").middleware(verified()).group(|route| {
        // ...
    });
}
```

Laravel 还内置了两个默认中间件组：`src/routes/web.rs` 中的路由运行在 `web` 组中，`src/routes/api.rs` 中的路由运行在 `api` 组中。若要向这两个组添加中间件，请在 `src/app.rs` 中调用 `web` 或 `api`。下面的例子为所有 Web 页面添加了耗时响应头，并要求所有 API 请求都必须携带有效令牌：

```rust
.with_middleware(|middleware, _| {
    middleware.web(|web| {
        web.append(add_server_timing);
    });

    middleware.api(|api| {
        api.prepend(ensure_token_is_valid);
    });
})
```

<a name="excluding-middleware"></a>
### 排除中间件

有时某条路由需要跳过所在路由组中的某个中间件。例如，Stripe 发送 Webhook 请求时无法附带 CSRF 令牌，因此 Webhook 路由需要跳过 `web` 组的 CSRF 防护。只需传入中间件类型调用 `without_middleware` 即可：

```rust
use laravel::http::middleware::PreventRequestForgery;

route
    .post("/webhooks/stripe", webhooks::stripe)
    .without_middleware::<PreventRequestForgery>();
```

如果多条路由都需要做同样的排除（例如所有 Webhook 路由），可以在 `group` 之前调用 `without_middleware`，嵌套子路由组中的路由也会一并跳过该中间件：

```rust
route.prefix("/webhooks").without_middleware::<PreventRequestForgery>().group(|route| {
    route.post("/stripe", webhooks::stripe);
    route.post("/github", webhooks::github);
});
```

若要排除你使用 `#[middleware]` 编写的自定义中间件，直接指定其函数名即可，例如 `without_middleware::<ensure_token_is_valid>()`。

`without_middleware` 无法排除全局中间件，因为全局中间件在 Laravel 确定匹配哪条路由之前就已经运行了。如需修改全局中间件，请参考[自定义默认中间件](#customizing-the-defaults)进行替换或移除。

<a name="ordering"></a>
### 执行顺序

当请求到达某条路由时，中间件按以下顺序依次执行：

1. 全局中间件（对所有请求生效）。
2. `web` 或 `api` 中间件组（取决于路由定义在 `src/routes/web.rs` 还是 `src/routes/api.rs`）。
3. 挂载在包含该路由的[路由组](routing.md#route-groups)上的中间件。嵌套路由组中，外层组的中间件先于内层组执行。
4. 直接挂载在路由定义上的中间件（如 `route.get(..).middleware(Authenticate)`）。

在每个层级内部，中间件按添加顺序依次执行；而在响应返回阶段，它们则按相反顺序依次处理响应。

由于全局中间件在路由匹配之前运行，因此未匹配到任何路由的请求也会经过全局中间件。同时，它们也在 `web` 组启动 Session 之前运行，所以全局中间件无法读取 Session 或已登录用户。需要访问这两者的中间件应挂载到具体路由或 `web` 中间件组中，以便在 `StartSession` 之后运行。

<a name="middleware-parameters"></a>
## 中间件自定义参数

有些中间件需要从使用它的路由接收额外参数，例如访问某页面所需的用户角色。请将这些参数放在 `next` 之后。例如，假设每个 `User` 都有一个 `role` 字段，而部分路由仅限编辑或管理员访问：

```rust
use laravel::auth::Auth;
use laravel::http::{Next, Request, Response, middleware};

#[derive(Clone, Copy, PartialEq)]
pub enum Role {
    Editor,
    Admin,
}

#[middleware]
pub async fn ensure_role(
    auth: Auth<User>,
    request: Request,
    next: Next,
    role: Role,
) -> laravel::Result<Response> {
    let user = auth.user().await?;

    laravel::abort_unless(user.is_some_and(|user| user.role == role), 403)?;

    Ok(next.run(request).await)
}
```

要在路由上使用 `ensure_role`，只需传入所需角色来调用它，如 `ensure_role(Role::Admin)`。你无需手动传递 `auth`、`request` 或 `next`，Laravel 会在请求到来时自动提供。下面的例子中，编辑可以更新文章，但只有管理员可以删除文章：

```rust
route.put("/posts/{post}", posts::update).middleware(ensure_role(Role::Editor));
route.delete("/posts/{post}", posts::destroy).middleware(ensure_role(Role::Admin));
```

Laravel 会在每次请求时克隆这些自定义参数，因此它们的类型必须实现 `Clone`。

<a name="laravels-default-middleware"></a>
## Laravel 默认中间件

新建的 Laravel 应用已经预注册了多个中间件。其中一部分作用于所有请求（如修剪表单输入空白、处理 API 跨域请求），另一部分仅作用于 `web` 组路由（如启动 Session、加密 Cookie 和防范跨站请求伪造）。你无需手动配置它们，但了解各自的职责很有帮助。它们按以下顺序依次运行：

| 中间件 | 作用范围 | 功能说明 |
| --- | --- | --- |
| 受信任代理 | 最先执行 | 除非请求来自[受信任代理](#trusting-proxies)，否则移除 `X-Forwarded-*` 请求头。 |
| `SecurityHeaders` | 全局 | 为每个响应添加[安全响应头](#security-headers)。 |
| `TrustHosts` | 全局 | 拒绝发往[非应用服务主机](#trusting-hosts)的请求。 |
| `HandleCors` | 全局 | 响应 API 的 [CORS 跨域请求](routing.md#cors)。 |
| `SpoofMethods` | 全局 | 允许 [HTML 表单](routing.md#form-method-spoofing)发送 `PUT`、`PATCH` 和 `DELETE` 请求。 |
| `TrimStrings` | 全局 | 修剪字符串输入两端的空白字符（密码字段除外）。 |
| `ConvertEmptyStringsToNull` | 全局 | 将空字符串输入转换为 `null`。 |
| `EncryptCookies` | `web` | 加密你设置的 [Cookie](cookies.md)，并在请求返回时自动解密。 |
| `StartSession` | `web` | 在请求开始前加载 [Session](session.md)，并在请求结束后保存。 |
| `PreventRequestForgery` | `web` | 拦截改变状态的跨站请求，详见 [CSRF 防护](csrf.md)。 |

<a name="customizing-the-defaults"></a>
### 自定义默认中间件

有时你可能需要调整某个默认中间件的配置，或者完全禁用它。例如，你可能希望除 Webhook 外都启用 CSRF 防护、保留 `secret` 字段两端空格，或者保留空字符串而不转为 `null`。`replace` 会在原位置换入一个重新配置好的中间件，`remove` 则将其彻底移除。两者都会同时检查全局中间件以及 `web` 和 `api` 组；如果某个中间件同时存在于多个位置，则会在每一处都被替换或移除：

```rust
use laravel::http::middleware::{ConvertEmptyStringsToNull, PreventRequestForgery, TrimStrings};

.with_middleware(|middleware, _| {
    middleware.replace(PreventRequestForgery::new().except(["webhooks/*"]));
    middleware.replace(TrimStrings::except(["secret"]));
    middleware.remove::<ConvertEmptyStringsToNull>();
})
```

你的 `with_middleware` 闭包在所有[扩展包](packages.md#service-providers)添加完各自的中间件之后运行，因此你也可以用 `replace` 和 `remove` 来调整扩展包注册的中间件。

<a name="trusting-proxies"></a>
### 信任代理

当应用运行在终止 TLS 的负载均衡器之后时，负载均衡器会通过 `X-Forwarded-*` 请求头传递原始请求的信息，包括客户端 IP 地址以及是否使用了 HTTPS。由于任何客户端都可以伪造这些请求头，除非请求确实来自你信任的代理，否则 Laravel 会忽略它们。未配置受信任代理时，`request.ip()` 返回的是负载均衡器的地址，生成的 URL 也会以 `http://` 开头。

请在 `src/app.rs` 中列出你的负载均衡器 IP 地址或网段：

```rust
.with_middleware(|middleware, _| {
    middleware.trust_proxies(["10.0.0.0/8"]);
})
```

如果你不确定负载均衡器的具体地址，可以传入 `"*"` 信任所有代理，此时客户端 IP 将取 `X-Forwarded-For` 中的第一个地址。

在 [Laravel Cloud](https://laravel.com/cloud) 上，你无需做任何配置——除非你自行列出了代理地址，否则 Laravel 会自动信任那里的所有代理。

> [!WARNING]
> 只有当你的负载均衡器会覆盖掉客户端发送的 `X-Forwarded-For` 请求头时，才应信任 `"*"`。否则，其中的第一个地址可能是客户端随意伪造的值。

<a name="trusting-hosts"></a>
### 信任主机

Laravel 会根据请求的 `Host` 生成绝对 URL（例如密码重置链接），因此伪造的 `Host` 请求头可能会导致这些链接指向恶意站点。在生产环境中，Laravel 仅响应 `APP_URL` 所在主机及其子域名的请求，其他主机均返回 `400 Bad Request`。在 `local` 和 `testing` 环境下则不检查主机名。

如果你的应用还服务于其他域名，请将它们列入信任列表。该列表会替换默认规则，因此别忘了把 `APP_URL` 的主机名也包含进去。`*.example.com` 匹配 `example.com` 的所有子域名，但不包含 `example.com` 本身：

```rust
.with_middleware(|middleware, _| {
    middleware.trust_hosts(["example.com", "*.example.com", "example.org"]);
})
```

<a name="security-headers"></a>
### 安全响应头

Laravel 会自动为每个响应（包括错误页面和 `public/` 中的静态文件）添加两个安全响应头，以保护用户免受点击劫持（Clickjacking）和 MIME 类型嗅探攻击：

| 响应头 | 作用 |
| --- | --- |
| `X-Frame-Options: SAMEORIGIN` | 防止其他站点通过 `<iframe>` 嵌入你的页面，同时仍允许同源页面嵌入。 |
| `X-Content-Type-Options: nosniff` | 指示浏览器严格遵循你发送的 `Content-Type`，不要根据内容自行猜测类型。 |

如果响应已经自行设置了其中某个响应头，Laravel 会保留你设置的值。如果应用前方的反向代理或 CDN 已经统一管理安全响应头，可以在 `src/app.rs` 中通过 `middleware.remove::<SecurityHeaders>()` 全局禁用它。

有时某个特定页面（例如对外公开的嵌入式小部件）需要被其他站点嵌入。由于 `SecurityHeaders` 是全局中间件，单条路由无法直接用 `without_middleware` 跳过它。此时可以在 `src/app.rs` 中将 `SecurityHeaders` 从全局栈移到 `web` 组（如果希望 API 响应也保留该头，则一并移到 `api` 组）：

```rust
// src/app.rs
use laravel::http::middleware::SecurityHeaders;

.with_middleware(|middleware, _| {
    middleware
        .remove::<SecurityHeaders>()
        .web(|web| {
            web.prepend(SecurityHeaders);
        })
        .api(|api| {
            api.prepend(SecurityHeaders);
        });
})
```

然后在 `src/routes/web.rs` 中将该中间件从可嵌入的路由上排除：

```rust
// src/routes/web.rs
route.get("/widget", widget::show).without_middleware::<SecurityHeaders>();
```

请注意，将 `SecurityHeaders` 移出全局中间件后，`public/` 中的静态文件以及未匹配路由返回的 `404` 响应将不再携带这两个安全响应头。

<a name="limits"></a>
## 请求限制

每条路由默认都对请求体大小和请求处理超时时间设有限制。默认值适用于大多数路由，但对于视频上传或大文件导出等场景可能需要放宽。每项限制本身都是一个中间件，因此你可以全局设置、在路由组上设置或为单条路由单独设置。当多处同时设置了同一项限制时，离路由最近的设置生效。

<a name="body-size"></a>
### 请求体大小

读入内存的请求体（如 JSON 或普通表单）上限为 2 MB；文件会流式写入磁盘的 multipart 表单上限为 16 MB。超出限制的请求会在路由中间件和处理器运行之前直接收到 `413 Content Too Large` 响应（即使处理器并不读取请求体也是如此）。此外，表单默认最多包含 1,000 个字段和 20 个上传文件，你可以通过 `SERVER_MAX_INPUT_VARS` 和 `SERVER_MAX_FILE_UPLOADS` 环境变量调高这些上限。

`LimitBody` 用于限制读入内存的请求体大小，`LimitUploads` 用于限制 multipart 表单大小：

```rust
use laravel::http::middleware::{LimitBody, LimitUploads};

route.post("/videos", videos::store).middleware(LimitUploads::megabytes(500));
route.post("/imports", imports::store).middleware(LimitBody::megabytes(10));
```

两者都提供 `bytes(..)` 来指定精确字节数，以及 `none()` 来取消限制（例如由路由自行流式读取请求体的场景）。若要为所有路由修改默认上限，请在 `src/app.rs` 中将它们追加到全局中间件：

```rust
.with_middleware(|middleware, _| {
    middleware
        .append(LimitBody::megabytes(8))
        .append(LimitUploads::megabytes(64));
})
```

<a name="timeouts"></a>
### 超时时间

单个请求的处理时长默认上限为 30 秒，超时将返回 `503 Service Unavailable` 响应。若要为某条路由延长处理时限，请设置 `Timeout`：

```rust
use laravel::http::middleware::Timeout;

route.get("/reports/export", reports::export).middleware(Timeout::after(2.minutes()));
```

`Timeout::none()` 可完全取消超时限制（例如长轮询接口）。超时计时会在处理器返回后停止，因此[流式响应](responses.md#streamed-responses)在处理器返回后仍可继续传输数据。

<a name="rate-limiting"></a>
## 限流

有些路由很容易被滥用，例如会触发发送邮件的联系表单，或执行高开销计算的 API 接口。为了保护它们，可以为路由添加 `Throttle` 中间件来限制每个客户端的请求频率。客户端超出配额后，Laravel 会返回 `429 Too Many Requests`，直到配额恢复。例如，下面这条路由限制每个客户端每分钟最多发送 60 条消息：

```rust
use laravel::http::middleware::Throttle;

route.post("/messages", messages::store).middleware(Throttle::per_minute(60));
```

有关按用户分别限流以及针对每次请求动态计算限额的更多信息，请参阅[限流文档](rate-limiting.md)。

<a name="cache-headers"></a>
## 缓存响应头

有些页面对所有访客呈现完全相同的内容，例如定价页。为了让浏览器和 CDN 缓存路由响应，可以在路由或路由组上挂载 `CacheHeaders`。它的方法直接对应 `Cache-Control` 指令：`public`、`private`、`no_cache`、`no_store`、`must_revalidate`、`immutable`、`max_age` 和 `s_maxage`。启用 `etag` 后，已缓存最新内容的浏览器将收到不含响应体的 `304 Not Modified`：

```rust
use laravel::http::middleware::CacheHeaders;

route
    .get("/pricing", pages::pricing)
    .middleware(CacheHeaders::new().public().max_age(5.minutes()).etag());
```

`CacheHeaders` 仅修改 `GET` 和 `HEAD` 请求的成功响应，因此错误页面绝不会被缓存。

> [!WARNING]
> `web` 中间件组会在响应上设置 Cookie（例如 Session Cookie），而共享缓存不应缓存带有 `Set-Cookie` 的响应。因此请仅在 `web` 组之外的路由（如 API 路由）上使用 `public`。

<a name="tower-layers"></a>
## Tower Layers

Laravel 基于 Axum 构建，因此任何 Tower layer 都可以作为中间件使用。在 `Cargo.toml` 中添加对应 layer 的 crate（例如开启了 `compression-gzip` feature 的 `tower-http`），然后用 `layer` 包装即可：

```rust
use laravel::http::layer;
use tower_http::compression::CompressionLayer;

.with_middleware(|middleware, _| {
    middleware.append(layer(CompressionLayer::new()));
})
```

若要移除通过这种方式添加的 layer，只需传入该 layer 的类型即可，例如 `middleware.remove::<CompressionLayer>()`。
