# Cookie

- [简介](#introduction)
- [读取 Cookie](#reading-cookies)
- [发送 Cookie](#sending-cookies)
    - [Cookie 属性](#cookie-attributes)
    - [删除 Cookie](#deleting-cookies)
- [Cookie 与加密](#cookies-and-encryption)
    - [从加密中排除 Cookie](#excluding-cookies-from-encryption)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Cookie 允许应用在访客的浏览器中存储少量数据，并在后续请求中读取回来，例如用户偏好的配色主题或是否关闭了产品引导。你可以从 `Request` 中读取传入的 Cookie，并将传出的 Cookie 附加到处理器返回的响应上。

位于 `web` 中间件组中的路由会自动对 Cookie 进行加密和签名，使访客无法读取或篡改其中的内容。位于 `web` 组之外的路由（如 `src/routes/api.rs` 中的路由）则会以明文发送 Cookie。对于应当仅保存在服务端的数据，请改用 [Session](session.md)。

<a name="reading-cookies"></a>
## 读取 Cookie

要从传入请求中获取 Cookie，请对 `Request` 调用 `cookie`。它返回 `Option<String>`，如果浏览器未发送该 Cookie 则返回 `None`：

```rust
use laravel::prelude::*;

pub async fn show(request: Request) -> String {
    let theme = request.cookie("theme").unwrap_or_else(|| "light".to_owned());

    format!("Your theme is {theme}")
}
```

在 `web` 中间件组的路由上，`request.cookie(...)` 会自动返回解密后的值。如果客户端篡改了 Cookie 值导致解密失败，`cookie` 会返回 `None`。

<a name="sending-cookies"></a>
## 发送 Cookie

要将 Cookie 附加到传出响应，请调用 `with_cookie`。传入 `(name, value)` 元组会创建一个会话级 Cookie，有效期持续到用户关闭浏览器为止：

```rust
use laravel::prelude::*;

pub async fn update() -> Response {
    Response::new("Saved").with_cookie(("theme", "dark"))
}
```

所有响应类型都支持 `with_cookie`，包括重定向、视图和 `Json`。例如，在更新设置后执行重定向的处理器可以直接将 Cookie 附加在 `Redirect` 上：

```rust
pub async fn update() -> Redirect {
    Redirect::to("/settings").with_cookie(("theme", "dark"))
}
```

附加 Cookie 时，如果响应上已存在同名、同路径且同域名的 Cookie，则会将其替换。[中间件](middleware.md)也可以向 `next.run(request)` 返回的响应附加 Cookie。

<a name="cookie-attributes"></a>
### Cookie 属性

如果需要为 Cookie 设置过期时间或自定义属性，请构造一个 `Cookie` 对象而不是传入元组。有效期通过[时间跨度](time.md)传入，例如 `30.days()`：

```rust
use laravel::cookie::{Cookie, SameSite};
use laravel::prelude::*;

pub async fn update() -> Response {
    Response::new("Saved")
        .with_cookie(Cookie::new("theme", "dark").max_age(30.days()))
        .with_cookie(Cookie::new("cookie_consent", "accepted").forever())
        .with_cookie(Cookie::new("embed", "1").same_site(SameSite::None).secure(true))
}
```

| 方法 | 属性 | 作用 |
| --- | --- | --- |
| `max_age(span)` | `Max-Age` | 将 Cookie 保留指定时长。 |
| `expires(time)` | `Expires` | 将 Cookie 保留至指定时刻，如 `laravel::now().end_of_day()?`。 |
| `forever()` | `Max-Age` | 将 Cookie 保留 400 天（浏览器允许的最长有效期）。 |
| `path(path)`, `domain(domain)` | `Path`, `Domain` | 指定浏览器在哪些路径和域名下发送该 Cookie。 |
| `secure(bool)` | `Secure` | 仅通过 HTTPS 发送 Cookie。 |
| `http_only(bool)` | `HttpOnly` | 对 JavaScript 隐藏 Cookie。传入 `false` 可允许脚本读取。 |
| `same_site(SameSite)` | `SameSite` | 控制浏览器在跨站请求中是否发送 Cookie：`Lax`、`Strict` 或 `None`。 |

除非手动覆盖，否则新建的 Cookie 会继承 [Session 配置](session.md#configuration)中的 `Path`、`Domain`、`Secure` 和 `SameSite` 默认值，且默认开启 `HttpOnly`。这些默认值对绝大多数 Cookie 来说都是安全的，通常你只需设置有效期即可。

<a name="deleting-cookies"></a>
### 删除 Cookie

要从浏览器中移除某个 Cookie，请在响应上调用 `without_cookie`。Laravel 会发送一个已过期的同名 Cookie，通知浏览器将其删除：

```rust
use laravel::prelude::*;

pub async fn dismiss() -> Response {
    Response::new("Dismissed").without_cookie("tour")
}
```

如果该 Cookie 最初设置时指定了自定义路径或域名，浏览器只有当删除 Cookie 的路径和域名完全匹配时才会将其移除。此时请传入带有相应属性的 `Cookie`：

```rust
use laravel::cookie::Cookie;

Response::new("Dismissed").without_cookie(Cookie::new("tour", "").path("/admin"))
```

<a name="cookies-and-encryption"></a>
## Cookie 与加密

`EncryptCookies` 中间件在 `web` [中间件组](middleware.md#middleware-groups)中排在第一位，它会使用应用的[加密密钥](encryption.md#configuration)加密所有传出的 Cookie。当浏览器在后续请求中带回这些 Cookie 时，`EncryptCookies` 会在处理器运行前将它们解密。如果某个 Cookie 因被访客篡改而解密失败，`EncryptCookies` 会将其丢弃，`request.cookie(...)` 将返回 `None`。

> [!WARNING]
> `EncryptCookies` 仅加密经过它返回的响应上的 Cookie。在 `web` 组之外运行的中间件（例如全局中间件）所设置的 Cookie 会以明文发送。

<a name="excluding-cookies-from-encryption"></a>
### 从加密中排除 Cookie

有时 JavaScript 或其他应用需要直接读取某个 Cookie，例如在页面渲染前应用访客配色主题的脚本。若要将特定 Cookie 排除在加密之外，请在 `src/app.rs` 的 `with_middleware` 中替换 `EncryptCookies`：

```rust
use laravel::cookie::EncryptCookies;
use laravel::prelude::*;

Application::configure()
    .with_middleware(|middleware, _| {
        middleware.replace(EncryptCookies::except(["theme"]));
    })
```

为了使浏览器中的 JavaScript 能够读取该 Cookie，在附加它时还需禁用 `HttpOnly`：

```rust
Response::new("Saved").with_cookie(Cookie::new("theme", "dark").http_only(false))
```

> [!WARNING]
> 请仅对不含敏感数据的 Cookie 禁用加密。访客可以随意读取和修改未加密的 Cookie，因此务必将其值视为不可信的用户输入。

<a name="testing"></a>
## 测试

在测试中，使用 `cookie` 发送传入 Cookie，并使用 `assert_cookie` 和 `assert_cookie_expired` 断言传出 Cookie。这些方法都直接使用明文值，因此你无需自己手动加解密 Cookie：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_theme_can_be_changed(app: Application) {
    app.get("/").cookie("theme", "dark").await.assert_see("Your theme is dark");

    app.post("/theme").await.assert_cookie("theme", "dark");

    app.post("/tour/dismiss").await.assert_cookie_expired("tour");
}
```

关于使用 `with_cookies_from` 将一个响应的 Cookie 传递到下一个请求，请参阅测试指南中的 [Cookie 与 Session](testing.md#cookies-and-sessions) 一节。
