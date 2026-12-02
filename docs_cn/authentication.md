# 用户认证

- [简介](#introduction)
- [基础配置](#setting-up)
    - [用户模型类型](#your-user-type)
    - [注册 Session 看守器](#registering-a-guard)
    - [标记认证页面](#marking-pages)
- [用户登录](#logging-users-in)
    - [尝试登录](#attempting-a-login)
    - [限制登录尝试次数](#throttling-login-attempts)
    - [记住我（Remember Me）](#remembering-users)
    - [直接登录已有用户](#logging-in-a-user-you-already-have)
    - [自行处理登录失败](#handling-a-failed-login-yourself)
- [获取当前登录用户](#retrieving-the-logged-in-user)
- [保护路由](#protecting-routes)
    - [重定向未登录访客](#redirecting-guests)
    - [仅限访客访问的页面](#pages-for-guests-only)
- [退出登录](#logging-out)
    - [注销其他设备](#logging-out-other-devices)
- [修改密码](#changing-a-password)
- [无状态认证](#request-guards)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 内置了基于 [Session](session.md) 和“记住我（Remember Me）”Cookie 的用户认证系统，同时提供[密码重置](passwords.md)和[邮箱验证](verification.md)功能，并允许应用完全掌控自己的登录页面和表单。如果希望支持用户通过 Google、GitHub 或 Microsoft 登录，请参阅[社交登录](social-login.md)指南。

认证系统通过“看守器（Guard）”和“用户提供者（User Provider）”协同工作：看守器负责在每次请求中识别用户身份，用户提供者则负责从存储（通常是 `users` 表）中加载用户。内置的 Session 看守器在 `web` 路由上使用 Session Cookie；对于基于令牌的 API，你可以定义[请求看守器（Request Guard）](#request-guards)。

当认证系统确定用户身份后，[用户授权（Authorization）](authorization.md)则负责决定该用户是否有权执行特定操作。

<a name="setting-up"></a>
## 基础配置

新建的应用已经自带了 `User` 模型、`users` 迁移文件以及在 `src/app.rs` 中注册好的 Session 看守器，同时将登录、注册和退出路由留给你的应用自行定制。下面各节将逐一介绍这些组成部分，方便你按需调整（例如改用用户名而非邮箱登录）。

<a name="your-user-type"></a>
### 用户模型类型

你的用户是一个派生了 `Authenticatable` 的[模型](models.md)。该派生宏默认从 `id`、`password` 和 `remember_token` 字段读取用户的 ID、密码哈希和记住令牌。位于 `src/models/user.rs` 的默认 `User` 模型如下：

```rust
use laravel::auth::{Authenticatable, RememberToken};
use laravel::hash::PasswordHash;
use laravel::model::model;
use laravel::time::Timestamp;

#[model]
#[derive(Authenticatable)]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    pub email_verified_at: Option<Timestamp>,
    #[serde(skip)]
    pub password: PasswordHash,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
```

`PasswordHash` 和 `RememberToken` 均未实现 `Serialize`，因此你必须跳过这两个字段 `User` 才能通过编译——这样一来，密码哈希和记住令牌就绝不会意外泄露到页面或 JSON 响应中。

用户默认使用邮箱地址登录。如果想改用其他列（如用户名）登录，只需在该字段上标注 `#[auth(username)]`。

`users` 表需要包含 `password` 列和可空的 `remember_token` 列。默认迁移会自动创建这两列：

```rust
tx.schema()
    .create("users", |table| {
        table.id();
        table.string("name");
        table.string("email").unique();
        table.timestamp("email_verified_at").nullable();
        table.string("password");
        table.remember_token();
        table.timestamps();
    })
    .await
```

<a name="registering-a-guard"></a>
### 注册 Session 看守器

Session 看守器将已登录用户的 ID 保存在 Session 中，并在每次请求时向用户提供者查询该用户。当你的用户是模型时，对应的提供者是 `model::Users`，它会通过模型查询来查找用户。在 `src/app.rs` 中注册该看守器：

```rust
use laravel::model;

use crate::models::User;

Application::configure()
    .with_auth(|auth, _| {
        auth.session::<model::Users<User>>();
    })
```

`model::Users` 默认按邮箱地址（或标注了 `#[auth(username)]` 的列）查找用户。如果你需要禁止特定账号（如被封禁的用户）访问应用，可以在[中间件](middleware.md)中拦截请求，或在[登录期间](#handling-a-failed-login-yourself)检查账号状态。

应用为单个用户类型注册一个 Session 看守器。对于管理员等角色划分，请在 `User` 模型上存储角色字段，并在[授权策略（Policy）](authorization.md)中进行校验。

<a name="marking-pages"></a>
### 标记认证页面

Laravel 需要知道哪些路由负责提供几个核心认证页面，以便将未登录访客重定向到登录表单，并生成密码重置或邮箱验证链接。请在对应的处理器上标注 `#[laravel::auth::page(..)]`：

```rust
use laravel::inertia::{self, Page, props};

#[laravel::auth::page(login)]
pub async fn show_login() -> Page {
    inertia::render("auth/Login", props! {})
}
```

该属性不会改变处理器本身的行为，你可以照常为其注册路由和生成链接。你无需标记所有页面，只需标注应用实际用到的页面即可（例如，如果应用不需要邮箱验证，可省略 `verification_notice` 和 `verify_email`）：

| 属性 | 页面 | 跳转来源 |
| --- | --- | --- |
| `#[laravel::auth::page(login)]` | 登录页面 | [`Authenticate`](#redirecting-guests)（针对未登录访客） |
| `#[laravel::auth::page(home)]` | 已登录用户的主页（如仪表盘） | [`RedirectIfAuthenticated`](#pages-for-guests-only)（针对已登录用户） |
| `#[laravel::auth::page(reset_password)]` | 设置新密码的表单页 | [密码重置邮件](passwords.md#sending-reset-links)中的链接 |
| `#[laravel::auth::page(verification_notice)]` | 提示用户验证邮箱的页面 | [`RequireVerifiedEmail`](verification.md#requiring-a-verified-email)（针对未验证邮箱的用户） |
| `#[laravel::auth::page(verify_email)]` | 执行邮箱验证的处理器 | [验证邮件](verification.md#sending-verification-links)中的链接 |

<a name="logging-users-in"></a>
## 用户登录

用户通过登录页上的表单提交凭据。接收表单提交的处理器会校验用户的邮箱和密码，随后将用户写入 Session，以便后续请求检索。

<a name="attempting-a-login"></a>
### 尝试登录

在该处理器中接收 `Auth<User>` 参数，并传入表单中的邮箱和密码调用 `attempt`。它会自动查找用户、核对密码并完成登录：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct Login {
    #[transform(lowercase)]
    #[validate(required, email)]
    email: String,
    #[validate(required)]
    password: Password,
    #[serde(default)]
    remember: bool,
}

pub async fn login(auth: Auth<User>, form: Valid<Login>) -> laravel::Result<Redirect> {
    auth.attempt(&form.email, &form.password).remember(form.remember).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

表单将 `password` 字段声明为 `laravel::hash::Password` 而非 `String`。`Password` 类型会避免明文密码被写入日志，并在密码过长无法哈希时直接在字段上返回验证错误。详情请参阅哈希指南中的[密码字段](hashing.md#password-fields)一节。

当邮箱或密码错误时，`attempt` 会返回[表单验证](validation.md)错误：浏览器会重定向回原表单并在 `email` 字段上显示 `"These credentials do not match our records."`，JSON 客户端则会收到 `422` 响应。如果 `User` 使用 `#[auth(username)]` 标记了其他字段，错误会关联到该字段上，因此请确保表单字段名与之保持一致。

登录成功后，`attempt` 会重新生成 Session ID、将用户存入 Session 并返回该用户。`Redirect::intended` 会将用户送回被 [`Authenticate`](#redirecting-guests) 拦截前原本打算访问的 URL，若无记录则回退到你指定的路由。

Laravel 使用 Bcrypt 哈希密码。当你调高 `BCRYPT_ROUNDS` 时，`attempt` 会在用户下次登录时自动用新的工作因子重新哈希密码，详见[哈希指南](hashing.md#determining-if-a-password-needs-to-be-rehashed)。

<a name="throttling-login-attempts"></a>
### 限制登录尝试次数

请对登录处理器进行限流，防止攻击者每分钟暴力枚举数千次密码。若要仅统计失败的尝试并在登录成功后清空计数，可以提取 `ValidRequest<Login>` 以获取客户端 IP 地址，在调用 `attempt` 前先检查[限流](rate-limiting.md#counting-only-some-attempts)，并仅在失败时调用 `hit`：

```rust
use laravel::auth::Auth;
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::validation::ValidRequest;

pub async fn login(auth: Auth<User>, login: ValidRequest<Login>) -> laravel::Result<Redirect> {
    let limit = Limit::per_minute(5);

    let key = format!("login:{}|{}", login.email.to_lowercase(), login.request().ip());

    rate_limit::check(&key, limit).await??;

    if let Err(error) = auth.attempt(&login.email, &login.password).remember(login.remember).await {
        rate_limit::hit(&key, limit).await?;
        return Err(error);
    }

    rate_limit::clear(&key).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

<a name="remembering-users"></a>
### 记住我（Remember Me）

许多应用在登录表单上都提供了“记住我”复选框。调用 `attempt` 时，将其布尔值传给 `remember` 即可：

```rust
auth.attempt(&form.email, &form.password)
    .remember(form.remember)
    .await?;
```

勾选了“记住我”的用户会收到一个有效期为 400 天的加密 Cookie。即使他们的 Session 已过期，下次访问时该 Cookie 也会自动帮他们重新登录。

<a name="logging-in-a-user-you-already-have"></a>
### 直接登录已有用户

如果需要在不校验密码的情况下直接登录某个用户（例如用户刚完成注册后），请将该用户传给 `login`：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::model::create;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct SignUp {
    #[validate(required, max_length(255))]
    name: String,
    #[transform(lowercase)]
    #[validate(required, email, unique(User::email))]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
}

pub async fn sign_up(
    auth: Auth<User>,
    Valid(form): Valid<SignUp>,
) -> laravel::Result<Redirect> {
    let user = create!(User {
        name: &form.name,
        email: &form.email,
        password: &form.password,
    })
    .await?;

    auth.login(&user).await?;

    Ok(redirect!(dashboard::show))
}
```

`create!` 会自动为你哈希密码，确保明文密码绝不会进入数据库。`login` 同样支持链式调用 `.remember(true)`。

在 PostgreSQL 和 SQLite 上，文本比较默认区分大小写，因此 `Taylor@example.com` 和 `taylor@example.com` 在注册或登录时无法匹配。添加 `#[transform(lowercase)]` 可以在 `unique(User::email)` 和 `attempt` 执行前将邮箱规范化为小写。详情请参阅验证指南中的[转换输入字段](validation.md#transforming-input-fields)一节。

<a name="handling-a-failed-login-yourself"></a>
### 自行处理登录失败

在内部，`attempt` 实际上是依次调用 `validate` 和 `login`。如果你想在登录失败时执行自定义逻辑，可以手动调用这两个方法：`validate` 会校验邮箱和密码并返回 `Option<User>`，但不会执行登录。

例如，假设 `users` 表有一个可空的 `suspended_at` 列。下面这个用于处理[上述](#attempting-a-login) `Login` 表单的处理器会记录失败的登录尝试，并向被封禁的用户提示账号已被锁定：

```rust
use laravel::auth::Auth;
use laravel::prelude::*;
use laravel::validation::invalid;

pub async fn login(auth: Auth<User>, form: Valid<Login>) -> laravel::Result<Redirect> {
    let Some(user) = auth.validate(&form.email, &form.password).await? else {
        tracing::info!(email = form.email, "failed login");

        invalid!(email => "These credentials do not match our records.");
    };

    if user.suspended_at.is_some() {
        invalid!(email => "This account has been suspended.");
    }

    auth.login(&user).remember(form.remember).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

<a name="retrieving-the-logged-in-user"></a>
## 获取当前登录用户

对于必须已登录才能访问的处理器，可以直接提取 `Authenticated<User>`，它会自动解引用为你的 `User` 模型：

```rust
use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};

pub async fn show(user: Authenticated<User>) -> Page {
    inertia::render("Dashboard", props! { "name" => &user.name })
}
```

如果有未登录访客访问该路由，Laravel 会在处理器运行前将其重定向到登录页（或对 JSON 请求返回 `401`），行为与 [`Authenticate`](#redirecting-guests) 中间件一致。

对于同时面向访客和已登录用户的路由，请提取 `Auth<User>` 并调用 `auth.user().await?`，它会返回 `Option<User>`：

```rust
use laravel::auth::Auth;
use laravel::inertia::{self, Page, props};

pub async fn home(auth: Auth<User>) -> laravel::Result<Page> {
    let name = auth.user().await?.map(|user| user.name);

    Ok(inertia::render("Home", props! { "name" => name }))
}
```

`Auth<User>` 还提供了 `check()`（返回 `bool`）和 `id()`（返回 `Option<Id>`），并且可以在任何支持提取器的地方使用，包括[中间件](middleware.md)：

```rust
if auth.check().await? {
    // 用户已登录...
}

if let Some(user_id) = auth.id().await? {
    // ...
}
```

当你手头只有 `&Request` 而没有提取器参数时（例如在 Inertia 中间件的 [`share`](inertia.md#shared-data) 方法中），请带上显式类型注解调用 `request.user()`：

```rust
async fn share(&self, request: &Request) -> laravel::Result<Props> {
    let user: Option<User> = request.user().await?;

    Ok(props! { user => user })
}
```

如果只需要判断当前是否已登录而无需加载完整用户模型，可以调用 `request.authenticated()`，它直接返回 `bool` 且无需指定类型参数：

```rust
if request.authenticated().await? {
    // ...
}
```

Laravel 会在单次请求期间缓存解析出的用户，因此 `Auth`、`Authenticated`、`request.user()` 和 `request.authenticated()` 都会共享同一次查询结果。

<a name="protecting-routes"></a>
## 保护路由

`Authenticate` 中间件只允许已登录的用户通过。在路由文件中将其挂载到需要保护的路由组上：

```rust
use laravel::auth::Authenticate;
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route.middleware(Authenticate).group(|route| {
        route.get("/dashboard", dashboard::show);
        route.get("/settings", settings::show);
    });
}
```

<a name="redirecting-guests"></a>
### 重定向未登录访客

`Authenticate` 会将未登录访客重定向到[登录页面](#marking-pages)。如果访客当时是以 `GET` 请求访问页面，Session 会记住该 URL，以便用户登录后通过 `Redirect::intended` 返回原页面。期望 JSON 的请求或未配置登录页的应用则会收到 `401` 响应。

<a name="pages-for-guests-only"></a>
### 仅限访客访问的页面

`RedirectIfAuthenticated` 中间件会将已登录用户重定向到[主页](#marking-pages)（若未标记主页则重定向到 `/`）。它适合用于登录页等仅限未登录访客访问的页面：

```rust
use laravel::auth::RedirectIfAuthenticated;

route.middleware(RedirectIfAuthenticated).group(|route| {
    route.get("/login", auth::show_login);
    route.post("/login", auth::login);
});
```

<a name="logging-out"></a>
## 退出登录

要让用户退出登录，请调用 `logout`。它会清空 Session、重新生成 Session ID 和 CSRF 令牌，并使该用户在所有设备上的“记住我”Cookie 失效：

```rust
use laravel::auth::Auth;
use laravel::inertia::Inertia;
use laravel::prelude::*;

pub async fn logout(auth: Auth<User>, inertia: Inertia) -> laravel::Result<Redirect> {
    auth.logout().await?;

    inertia.clear_history();

    Ok(Redirect::to("/"))
}
```

退出登录后，浏览器的后退按钮仍可能展示用户登录期间查看过的页面。配合 [Inertia](inertia.md#history-encryption)，可以在 Inertia 中间件中开启历史记录加密，并在用户退出时像上面那样调用 `clear_history`，这样后退按钮就无法再还原这些页面：

```rust
impl inertia::Middleware for HandleInertiaRequests {
    // ...

    fn configure(&self, config: inertia::Config) -> inertia::Config {
        config.encrypt_history(true)
    }
}
```

<a name="logging-out-other-devices"></a>
### 注销其他设备

如果希望让用户在不退出当前设备的情况下注销其他设备上的所有活跃会话，请先验证用户当前密码，然后将其传给 `update_password`：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct LogoutOtherDevices {
    #[validate(required, current_password)]
    password: Password,
}

pub async fn logout_other_devices(
    auth: Auth<User>,
    Valid(form): Valid<LogoutOtherDevices>,
) -> laravel::Result<Redirect> {
    auth.update_password(&form.password).await?;

    Ok(Redirect::back().with("status", "You're logged out on your other devices."))
}
```

在底层，Laravel 会在每个 Session 和“记住我”Cookie 中保存用户密码哈希的签名指纹，并在每次请求时进行核对。由于 Bcrypt 每次哈希密码都会生成全新的随机盐，即使传入相同的密码，调用 `update_password` 也会生成不同的存储哈希。Laravel 会刷新当前设备的指纹（使其保持登录），而其他设备上的 Session 和“记住我”Cookie 在下一次请求时都会因指纹校验失败而自动退出登录。

<a name="changing-a-password"></a>
## 修改密码

要修改当前登录用户的密码，请调用 `update_password`。它会自动哈希新密码、保存到数据库并保持当前设备处于登录状态。请同时要求用户输入当前密码，以防有人趁用户电脑未锁屏时盗改密码：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdatePassword {
    #[validate(required, current_password)]
    current_password: Password,
    #[validate(required, password, confirmed)]
    password: Password,
}

pub async fn update(
    auth: Auth<User>,
    Valid(form): Valid<UpdatePassword>,
) -> laravel::Result<Redirect> {
    auth.update_password(&form.password).await?;

    Ok(Redirect::back().with("status", "Password updated."))
}
```

修改密码会注销用户在其他所有设备上的 Session 和“记住我”Cookie（包括任何攻击者正在使用的会话）。只要数据库中存储的密码哈希发生变更（即使是通过控制台命令等其他方式修改的），这一机制都会生效。

<a name="request-guards"></a>
## 无状态认证

移动应用或第三方服务器等 API 客户端通常使用 Bearer Token、API Key 请求头或签名凭据来认证每次请求，而不依赖 Session Cookie。若要实现无状态请求认证，请在[服务](container.md)上实现 `RequestGuard` trait。其 `user` 方法会检查传入的 `Request`，返回匹配的用户，或在认证失败时返回 `None`。

请在数据库中存储 API 令牌的哈希值而非明文令牌，以免数据库泄露导致线上凭据暴露。假设你的 `users` 表有一个 `api_token` 列，保存着使用 [`sha2`](https://docs.rs/sha2) 和 [`hex`](https://docs.rs/hex) crate（通过 `cargo add sha2 hex` 安装）计算的 SHA-256 哈希。下面这个位于 `src/http/guards.rs` 的看守器会从 `Authorization: Bearer` 请求头中读取令牌：

```rust
use laravel::auth::RequestGuard;
use laravel::container::singleton;
use laravel::prelude::*;
use sha2::{Digest, Sha256};

use crate::models::User;

#[singleton]
pub struct ApiTokens;

impl RequestGuard for ApiTokens {
    type User = User;

    async fn user(&self, request: &Request) -> laravel::Result<Option<User>> {
        let Some(token) = request.bearer_token() else {
            return Ok(None);
        };

        let hash = hex::encode(Sha256::digest(token));

        User::first_where(User::api_token.eq(hash)).await
    }
}
```

使用 `Authenticate::via` 即可用该看守器保护路由，它会在每次请求时运行该看守器：

```rust
use laravel::auth::Authenticate;

route.middleware(Authenticate::via::<ApiTokens>()).group(|route| {
    route.get("/me", users::me);
});
```

如果看守器返回 `None`，Laravel 会返回与 `Authenticate` 相同的未认证响应：JSON 请求返回 `401`，浏览器请求则重定向到登录页。否则，`Authenticated<User>`、`Auth<User>` 和 `request.user()` 都会解析为该已认证用户：

```rust
use laravel::prelude::*;

pub async fn me(Authenticated(user): Authenticated<User>) -> Json<User> {
    Json(user)
}
```

请求看守器不依赖 Session，因此可以直接用于 `api` 路由组。由于这些路由没有 Session，在其中调用 `login`、`attempt`、`logout` 和 `update_password` 会返回服务端错误。

<a name="testing"></a>
## 测试

在测试中，使用 `acting_as` 以已登录用户的身份发送测试请求：

```rust
use app::models::User;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_dashboard_greets_the_user(app: Application) -> laravel::Result<()> {
    let user = User::factory().create().await?;

    app.get("/dashboard")
        .acting_as(&user)
        .await
        .assert_ok()
        .assert_see(&format!("Hello, {}", user.name));

    Ok(())
}
```

`acting_as` 同样适用于由[请求看守器](#request-guards)保护的路由，无需真正走一遍看守器校验。

若要测试登录流程本身，可以使用模型工厂创建一个用户，并将凭据 POST 到登录路由：

```rust
use app::models::User;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_can_log_in(app: Application) -> laravel::Result<()> {
    let user = create!(User::factory() { password: "password" }).await?;

    let response = app
        .post("/login")
        .form([("email", user.email.as_str()), ("password", "password")])
        .await;

    response
        .assert_redirect_to("/dashboard")
        .assert_authenticated_as(&user);

    app.get("/dashboard")
        .with_cookies_from(&response)
        .await
        .assert_ok();

    Ok(())
}
```

`assert_authenticated` 验证 Session 中已有用户登录，`assert_authenticated_as(&user)` 验证当前登录的是指定用户，而 `assert_guest` 则确认当前没有任何用户登录（例如提交了错误密码后）。传入 `with_cookies_from(&response)` 可以将上一个响应的 Session Cookie 带入下一个请求。
