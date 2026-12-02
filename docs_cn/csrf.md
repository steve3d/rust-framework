# CSRF 防护

- [简介](#introduction)
- [Laravel 如何保护你的应用](#how-laravel-protects-your-application)
- [发送令牌](#sending-the-token)
    - [HTML 表单](#forms)
    - [JavaScript 与 Inertia](#javascript-and-inertia)
- [从防护中排除 URI](#excluding-uris-from-protection)
- [接受来自子域名的请求](#accepting-requests-from-subdomains)

<a name="introduction"></a>
## 简介

跨站请求伪造（CSRF）是一种恶意攻击：其他网站会诱导已登录用户的浏览器向你的应用发送非本意的请求。例如，假设你的应用有一条 `/user/email` 路由，接收 `POST` 请求以修改用户的邮箱地址。如果没有防护，恶意网站就可以在页面中放置一个将邮箱设为攻击者邮箱的表单，并在页面加载时自动提交：

```html
<form action="https://your-application.com/user/email" method="POST">
    <input type="email" name="email" value="malicious-email@example.com">
</form>

<script>
    document.forms[0].submit();
</script>
```

用户的浏览器会自动在请求中携带 Session Cookie。因此，只要攻击者诱骗你的某个用户打开该页面，你的应用就会把该用户的邮箱修改为攻击者的邮箱。

Laravel 默认为你抵御这类请求。`web` [中间件组](middleware.md#middleware-groups)中包含了一个中间件，会校验除 `GET`、`HEAD` 和 `OPTIONS` 之外的所有请求。由于这三个方法不会被校验，请确保响应它们的路由不会修改任何数据。

<a name="how-laravel-protects-your-application"></a>
## Laravel 如何保护你的应用

`web` 组中的 `PreventRequestForgery` 中间件分两步校验每个请求：

1. 如果浏览器的 `Sec-Fetch-Site` 请求头表明请求来自你应用自身的同源（Same-origin），中间件会直接放行。现代浏览器在 HTTPS 下都会发送该请求头，因此这一步覆盖了来自你自家页面的绝大多数请求。
2. 否则，请求必须携带存储在用户 [Session](session.md) 中的 CSRF 令牌。如果令牌缺失或不匹配，中间件会以 `419` 响应拒绝该请求。

其他网站无法读取你的用户的令牌，因此也就无法伪造携带有效令牌的请求。此外，每次用户登录或退出时，Laravel 都会更换令牌。

如果应用使用了 [Inertia](inertia.md)，你可以在发生 `419` 时将用户重定向回表单并附上提示消息，而不是直接展示 `419` 错误页。详情请参阅 Inertia 指南中的[过期页面](inertia.md#expired-pages)一节。

<a name="sending-the-token"></a>
## 发送令牌

来自你自家页面的绝大多数请求都能通过 `Sec-Fetch-Site` 检查，因此 `PreventRequestForgery` 甚至无需读取它们的 CSRF 令牌。然而，旧版浏览器不会发送 `Sec-Fetch-Site` 头，且所有浏览器在纯 HTTP 下都不会发送该头，这些请求就必须携带令牌。为了确保所有请求都能正常通过，请在你的所有表单和 JavaScript 请求中发送 CSRF 令牌。

<a name="forms"></a>
### HTML 表单

HTML 表单通过名为 `_token` 的隐藏字段发送令牌。你无需手写这个字段，只需在[视图](templates.md#forms-and-csrf)的表单内部调用 `csrf_field()`，Laravel 就会渲染出包含当前令牌的隐藏输入框：

```html
<form method="POST" action="/profile">
    {{ csrf_field() }}

    <!-- 渲染为 <input type="hidden" name="_token" value="..."> -->
</form>
```

<a name="javascript-and-inertia"></a>
### JavaScript 与 Inertia

JavaScript 请求通常无需额外配置。在 `web` 组路由返回的每个响应上，`PreventRequestForgery` 中间件都会将 CSRF 令牌写入 `XSRF-TOKEN` Cookie。Axios 等 HTTP 客户端以及 [Inertia](inertia.md) 客户端会自动读取该 Cookie，并在请求头中以 `X-XSRF-TOKEN` 传回其值。

部分客户端（如浏览器原生的 `fetch`）不会自动读取该 Cookie。对于这类客户端，请改为在 `X-CSRF-TOKEN` 请求头中发送令牌。首先在布局视图中使用 `csrf_token()` 将令牌渲染到 `<meta>` 标签中：

```html
<meta name="csrf-token" content="{{ csrf_token() }}">
```

然后在每次发送请求时读取该标签（不要只在页面加载时读取一次，因为用户登录后令牌会更新）：

```js
fetch("/messages", {
    method: "POST",
    headers: {
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": document.querySelector('meta[name="csrf-token"]').content,
    },
    body: JSON.stringify({ body: "Hello!" }),
});
```

<a name="excluding-uris-from-protection"></a>
## 从防护中排除 URI

有时你需要将少数 URI 排除在 CSRF 防护之外。例如，如果你使用 Stripe 处理支付并接入了其 Webhook，Stripe 的服务器会直接向你的应用发送 POST 请求，而 Stripe 不可能知道用户的 CSRF 令牌。在这类场景中，应当改为使用服务商发来的请求签名来校验请求合法性。

Webhook 通常不需要使用 Session，因此最适合放在 `src/routes/api.rs` 中（该文件不受 CSRF 防护）。如果你仍想将 Webhook 保留在 `src/routes/web.rs` 中，则可以将其从 `PreventRequestForgery` 中排除。

若要一次性排除多个 URI（例如所有 Webhook 路由），请在 `src/app.rs` 中替换 `PreventRequestForgery` 中间件并列出要跳过的 URI。`*` 可匹配 URI 的任意部分，因此 `stripe/*` 会排除 `/stripe/webhook`、`/stripe/refunds` 以及 `/stripe` 下的所有其他 URI：

```rust
use laravel::http::middleware::PreventRequestForgery;

.with_middleware(|middleware, _| {
    middleware.replace(
        PreventRequestForgery::new().except(["stripe/*", "webhooks/*"]),
    );
})
```

如果只想排除单条路由，也可以直接在路由文件中对该路由调用 `without_middleware`，让排除规则紧挨着对应的路由定义：

```rust
use laravel::http::middleware::PreventRequestForgery;

route
    .post("/stripe/webhook", webhooks::stripe)
    .without_middleware::<PreventRequestForgery>();
```

<a name="accepting-requests-from-subdomains"></a>
## 接受来自子域名的请求

有些应用横跨多个子域名且相互之间会提交表单。例如，`dashboard.example.com` 上的页面可能会向 `example.com` 提交表单。浏览器会将此类请求标记为同站（Same-site）而非同源（Same-origin），因此 `PreventRequestForgery` 默认会要求校验 CSRF 令牌。若要允许来自其他子域名的请求无需令牌即可通过，请在 `src/app.rs` 中替换为调用了 `allow_same_site` 的中间件：

```rust
use laravel::http::middleware::PreventRequestForgery;

.with_middleware(|middleware, _| {
    middleware.replace(PreventRequestForgery::new().allow_same_site());
})
```
