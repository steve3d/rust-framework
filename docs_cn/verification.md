# 邮箱验证

- [简介](#introduction)
- [配置邮箱验证](#setting-up-verification)
- [发送验证链接](#sending-verification-links)
- [验证邮箱](#verifying-the-email)
- [要求已验证邮箱](#requiring-a-verified-email)
- [修改用户邮箱](#changing-the-email)
- [自定义验证邮件](#customizing-the-verification-email)
- [测试](#testing)

<a name="introduction"></a>
## 简介

许多 Web 应用要求用户在访问敏感功能或接收事务性邮件之前先确认其邮箱地址。Laravel 可以向用户收件箱发送带签名的验证链接、在链接被打开时完成校验，并通过中间件保护路由，同时将验证提示页面的渲染权完全交给你的应用。

在开始之前，请先配置好[用户认证](authentication.md)以便用户能够登录。

<a name="setting-up-verification"></a>
## 配置邮箱验证

要启用邮箱验证，请在 `User` 模型上派生 `MustVerifyEmail`。该派生宏默认从 `email` 读取用户邮箱，从 `email_verified_at` 读取验证时间戳。新建的应用已在 `User` 及其迁移中包含了这两列：

```rust
use laravel::auth::{Authenticatable, MustVerifyEmail};
use laravel::model::model;
use laravel::time::Timestamp;

#[model]
#[derive(Authenticatable, MustVerifyEmail)]
pub struct User {
    pub id: i64,
    pub email: String,
    pub email_verified_at: Option<Timestamp>,
    // ...
}
```

Laravel 使用[邮件系统](mail.md)通过 `mail::to(&user)` 发送验证链接。为了让 `User` 可以作为收件人传入，请在 `src/models/user.rs` 中实现 `From<&User> for Address`（详见[收件人](mail.md#recipients)）：

```rust
use laravel::mail::Address;

impl From<&User> for Address {
    fn from(user: &User) -> Self {
        Address::new(&user.email).with_name(&user.name)
    }
}
```

邮箱验证需要在 `Authenticate` 保护下注册三条路由：一条用于提示用户查收邮件的通知页、一条用于重新发送验证邮件，以及一条用于处理点击验证链接的路由。请为重发和验证路由配置独立的[限流桶](rate-limiting.md#throttling-routes)，既能防止恶意刷信和暴力猜测，又能让刚请求新链接的用户立即打开它：

```rust
use laravel::auth::Authenticate;
use laravel::http::middleware::Throttle;

route.middleware(Authenticate).group(|route| {
    route.get("/verify-email", verification::notice);

    route
        .post("/verify-email", verification::resend)
        .middleware(Throttle::per_minute(6).bucket("verification-resend"));

    route
        .get("/verify-email/{id}/{hash}", verification::verify)
        .middleware(Throttle::per_minute(6).bucket("verification-verify"));
});
```

每个验证链接都会在 `{id}` 和 `{hash}` 参数中携带用户 ID 及邮箱地址的哈希值，因此验证路由必须包含这两个参数。为了让 Laravel 找到通知页和验证路由，请使用 `#[laravel::auth::page(..)]` [标记](authentication.md#marking-pages)这两个处理器：

```rust
#[laravel::auth::page(verification_notice)]
pub async fn notice(user: Authenticated<User>) -> laravel::Result<Response> {
    // ...
}

#[laravel::auth::page(verify_email)]
pub async fn verify(verification: EmailVerification<User>) -> laravel::Result<Redirect> {
    // ...
}
```

<a name="sending-verification-links"></a>
## 发送验证链接

用户一完成注册就应发送第一封验证链接。在处理器中接收 `EmailVerification<User>` 参数，并将新用户传给 `send_link`。下面这个注册处理器创建用户、完成登录并发送验证链接：

```rust
use laravel::auth::{Auth, EmailVerification};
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
    verification: EmailVerification<User>,
    Valid(form): Valid<SignUp>,
) -> laravel::Result<Redirect> {
    let user = create!(User {
        name: &form.name,
        email: &form.email,
        password: &form.password,
    })
    .await?;

    auth.login(&user).await?;

    verification.send_link(&user).await?;

    Ok(redirect!(dashboard::show))
}
```

`send_link` 会[异步入队](mail.md#queueing-mail)一封 `VerificationEmail`，其中包含有效期为 60 分钟的签名链接。如果用户的邮箱已经验证过，它不会执行任何操作。

由于邮件可能会丢失或链接过期，通知页上应提供一个请求新链接的表单，提交到 `resend` 处理器。如果用户已经验证了邮箱（例如在另一个标签页中完成了验证），两个处理器都应直接将用户送往他们原本想访问的页面：

```rust
use laravel::auth::{EmailVerification, MustVerifyEmail};
use laravel::inertia::{self, props};
use laravel::prelude::*;

#[laravel::auth::page(verification_notice)]
pub async fn notice(user: Authenticated<User>) -> Response {
    if user.has_verified_email() {
        return Redirect::intended(dashboard::show, ()).into_response();
    }

    inertia::render("auth/VerifyEmail", props! { "email" => &user.email }).into_response()
}

pub async fn resend(
    user: Authenticated<User>,
    verification: EmailVerification<User>,
) -> laravel::Result<Redirect> {
    if user.has_verified_email() {
        return Ok(Redirect::intended(dashboard::show, ()));
    }

    verification.send_link(&user).await?;

    Ok(Redirect::back().with("status", "We've sent you a new verification link."))
}
```

`notice` 返回 `Response`，以便一个分支返回重定向，另一个分支渲染页面。

<a name="verifying-the-email"></a>
## 验证邮箱

当用户打开验证链接时，会触发标注了 `#[laravel::auth::page(verify_email)]` 的处理器。在其中调用 `verify`：

```rust
use laravel::auth::EmailVerification;
use laravel::prelude::*;

#[laravel::auth::page(verify_email)]
pub async fn verify(verification: EmailVerification<User>) -> laravel::Result<Redirect> {
    verification.verify().await?;

    Ok(Redirect::intended(dashboard::show, ()).with("status", "Your email is verified."))
}
```

`verify` 会校验链接未被篡改或过期，且确实是发送给当前已登录用户的当前邮箱地址；随后将用户的 `email_verified_at` 设为当前时间并返回该用户。用户两次打开同一个链接会得到相同的结果。

在以下三种情况下，`verify` 会拒绝无效请求：

- 未登录访客会被重定向到登录页；登录成功后，`Redirect::intended` 会将他们送回验证链接。
- 已过期或被篡改的链接会返回 `403` 及 [`InvalidSignature`](urls.md#responding-to-invalid-signed-routes)。
- 属于其他用户或旧邮箱地址的链接会返回 `403` 及 `InvalidVerificationLink`。

与其对过期或无效链接直接展示 `403` 错误页，你可以在处理器内部捕获 `InvalidSignature` 和 `InvalidVerificationLink`，并将用户重定向回验证通知页并附上状态提示：

```rust
use laravel::auth::{EmailVerification, InvalidVerificationLink};
use laravel::prelude::*;
use laravel::url::InvalidSignature;

#[laravel::auth::page(verify_email)]
pub async fn verify(verification: EmailVerification<User>) -> laravel::Result<Redirect> {
    if let Err(error) = verification.verify().await {
        if error.is::<InvalidSignature>() || error.is::<InvalidVerificationLink>() {
            return Ok(redirect!(notice).with(
                "status",
                "That verification link has expired or is invalid. Please request a new one.",
            ));
        }

        return Err(error);
    }

    Ok(Redirect::intended(dashboard::show, ()).with("status", "Your email is verified."))
}
```

你也可以通过注册自定义[错误渲染器](errors.md#rendering-errors)来全局处理这两种错误。

<a name="requiring-a-verified-email"></a>
## 要求已验证邮箱

某些页面（例如账单页）应等到用户验证邮箱后才允许访问。`RequireVerifiedEmail` 中间件仅放行已验证邮箱的用户，请将其放在 `Authenticate` 之后：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};

route.middleware(Authenticate).middleware(RequireVerifiedEmail).group(|route| {
    route.get("/billing", billing::show);
});
```

`RequireVerifiedEmail` 会将未验证邮箱的用户重定向到你的通知页。一旦用户打开验证链接，`verify` 处理器中的 `Redirect::intended` 会将他们送回最初请求的页面。期望 JSON 的请求则会收到 `403` 响应。

如果 `User` 未派生 `MustVerifyEmail`，`RequireVerifiedEmail` 会放行所有已登录用户。若要在自己的代码中直接检查验证状态，请调用 `user.has_verified_email()`：

```rust
use laravel::auth::MustVerifyEmail;

if !user.has_verified_email() {
    // ...
}
```

<a name="changing-the-email"></a>
## 修改用户邮箱

每当用户更新邮箱地址时，请在同一更新操作中清空 `email_verified_at`，并向新地址发送新的验证链接：

```rust
use laravel::auth::EmailVerification;
use laravel::model::update;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateEmail {
    #[transform(lowercase)]
    #[validate(required, email)]
    email: String,
}

pub async fn update_email(
    Authenticated(mut user): Authenticated<User>,
    verification: EmailVerification<User>,
    Valid(form): Valid<UpdateEmail>,
) -> laravel::Result<Redirect> {
    update!(user { email: &form.email, email_verified_at: None }).await?;

    verification.send_link(&user).await?;

    Ok(Redirect::back())
}
```

由于每个验证链接都是基于用户当前的邮箱地址计算的哈希，因此之前发送到旧邮箱的所有验证链接都会立即失效。

<a name="customizing-the-verification-email"></a>
## 自定义验证邮件

默认情况下，Laravel 使用内置的 `laravel::auth::VerificationEmail` 可邮寄类发送验证链接，主题为 `"Verify your email address"`，并使用 Laravel 的[邮件组件](mail.md#mail-components)渲染。

如果只想调整邮件措辞或排版而无需编写自定义可邮寄类，可以将 `resources/views/auth/verify-email.html` 复制到应用中的 `resources/views/vendor/laravel/auth/verify-email.html` 并按品牌风格编辑。该模板会收到表示签名验证链接的 `url` 和表示过期分钟数的 `minutes`。

若要发送自定义的[可邮寄类](mail.md#writing-mailables)，可以使用 `url` 构建链接，并在原本调用 `send_link` 的地方入队发送你自己的邮件。下面的 `VerifyYourEmail` 会按姓名问候用户，并渲染 `resources/views/mail/verify-your-email.html`：

```rust
use laravel::auth::{EmailVerification, MustVerifyEmail};
use laravel::mail::{self, Mailable};
use laravel::prelude::*;

#[derive(Mailable)]
#[mail(subject = "Verify your email address")]
pub struct VerifyYourEmail {
    pub name: String,
    pub url: String,
}

pub async fn resend(
    user: Authenticated<User>,
    verification: EmailVerification<User>,
) -> laravel::Result<Redirect> {
    if user.has_verified_email() {
        return Ok(Redirect::intended(dashboard::show, ()));
    }

    let url = verification.url(&user)?;

    mail::to(&user).queue(VerifyYourEmail { name: user.name.clone(), url }).await?;

    Ok(Redirect::back().with("status", "We've sent you a new verification link."))
}
```

与 `send_link` 不同，你自己的邮件即使用户已验证邮箱也会照常发出，因此请像上面处理器那样先做判断。

<a name="testing"></a>
## 测试

要测试邮箱验证，请先[模拟邮件系统](mail.md#testing)，从入队的 `VerificationEmail` 中读取签名 `url`，然后以该用户身份访问该链接：

```rust
use app::models::User;
use laravel::auth::VerificationEmail;
use laravel::mail;
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_can_verify_their_email(app: Application) -> laravel::Result<()> {
    let mail = mail::fake();
    let user = User::factory().unverified().create().await?;

    app.post("/verify-email").acting_as(&user).await.assert_redirect();

    let emails = mail.queued::<VerificationEmail>();
    let link = &emails[0].mailable().url;

    app.get(link)
        .acting_as(&user)
        .await
        .assert_redirect_to(route!(dashboard::show)?);

    Ok(())
}
```

默认的 `User` [模型工厂](factories.md)创建的是已验证用户，因此测试已验证用户时使用 `User::factory().create().await?`，测试未验证账号时则链式调用 `.unverified()`。
