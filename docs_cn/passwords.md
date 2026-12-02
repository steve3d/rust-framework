# 重置密码

- [简介](#introduction)
- [准备工作](#preparing-your-application)
- [注册路由](#routing)
- [发送重置链接](#sending-reset-links)
- [执行密码重置](#resetting-the-password)
    - [重置后自动登录](#logging-in-after-a-reset)
    - [展示表单前校验链接](#checking-a-link)
- [自定义重置邮件](#customizing-the-reset-email)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 可以通过 `Passwords<User>` 提取器帮你完成密码重置令牌的生成与校验、重置邮件的发送以及用户密码的更新，同时将路由与表单页面的控制权完全交给你的应用。

在开始之前，请先配置好[用户认证](authentication.md)以便用户能够登录。

<a name="preparing-your-application"></a>
## 准备工作

Laravel 使用[邮件系统](mail.md)通过 `mail::to(&user)` 发送密码重置邮件。为了让 `User` 可以作为收件人传入，请在 `src/models/user.rs` 中实现 `From<&User> for Address`（详见[收件人](mail.md#recipients)）：

```rust
use laravel::mail::Address;

impl From<&User> for Address {
    fn from(user: &User) -> Self {
        Address::new(&user.email).with_name(&user.name)
    }
}
```

重置邮件默认[异步入队发送](mail.md#queueing-mail)，以避免请求干等邮件服务商响应，因此需要运行[队列处理器](queues.md#running-the-worker)来投递邮件。

Laravel 会将重置令牌保存在默认[缓存](cache.md)存储中。如果你部署了多台服务器，请使用所有服务器共享的存储（如 `database` 或 `redis`），而不要使用 `memory`。

重置链接以当前请求的 Host 开头。在生产环境中，Laravel 仅响应 `APP_URL` 所在主机及其子域名的请求，因此伪造的 `Host` 请求头无法将重置链接指向其他站点。如果应用还服务于其他域名，请将它们添加到[受信任主机列表](middleware.md#trusting-hosts)中。

<a name="routing"></a>
## 注册路由

密码重置需要四条路由：两条用于展示“忘记密码”表单和发送重置链接，另外两条用于展示重置表单和保存新密码。请将它们添加到 `web` 路由中，并置于 `RedirectIfAuthenticated` 保护之下（已登录用户访问时会被直接送回主页）：

```rust
use laravel::auth::RedirectIfAuthenticated;

route.middleware(RedirectIfAuthenticated).group(|route| {
    route.get("/forgot-password", passwords::show_forgot_password);
    route.post("/forgot-password", passwords::send_reset_link);
    route.get("/reset-password/{token}", passwords::show_reset_password);
    route.post("/reset-password", passwords::reset_password);
});
```

<a name="sending-reset-links"></a>
## 发送重置链接

“忘记密码”页面应展示一个包含 `email` 字段的表单。用户提交后，验证邮箱并传给 `send_reset_link`，它会向用户发送指向重置页面的邮件链接：

```rust
use laravel::auth::Passwords;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct ForgotPassword {
    #[validate(required, email)]
    email: String,
}

pub async fn show_forgot_password() -> Page {
    inertia::render("auth/ForgotPassword", props! {})
}

pub async fn send_reset_link(
    passwords: Passwords<User>,
    Valid(form): Valid<ForgotPassword>,
) -> laravel::Result<Redirect> {
    passwords.send_reset_link(&form.email).await?;

    Ok(
        Redirect::back()
            .with("status", "If that email has an account, we've sent it a reset link."),
    )
}
```

当没有用户匹配该邮箱时，`send_reset_link` 不会发送任何邮件但仍返回相同结果，以确保响应不会泄露某个邮箱是否已注册账号——请务必在两种情况下展示完全相同的提示消息。如果用户在 60 秒内再次请求链接，`send_reset_link` 会跳过发送；超过 60 秒后，新链接会替换旧链接。

<a name="resetting-the-password"></a>
## 执行密码重置

邮件中的链接会打开你使用 `#[laravel::auth::page(reset_password)]` [标记](authentication.md#marking-pages)的处理器。重置令牌通过 `{token}` 路由参数传入，邮箱地址则通过查询字符串传入，例如 `https://acme.test/reset-password/4Fq…?email=taylor%40laravel.com`。

重置页面应展示包含邮箱、新密码及其确认字段以及隐藏令牌字段的表单。用户提交后，将表单值传给 `reset`：

```rust
use laravel::auth::Passwords;
use laravel::hash::Password;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct ResetPassword {
    #[validate(required)]
    token: String,
    #[validate(required, email)]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
}

#[laravel::query]
pub struct ResetLink {
    #[default]
    email: String,
}

#[laravel::auth::page(reset_password)]
pub async fn show_reset_password(
    Params(token): Params<String>,
    Query(ResetLink { email }): Query<ResetLink>,
) -> Page {
    inertia::render(
        "auth/ResetPassword",
        props! { "token" => token, "email" => email },
    )
}

pub async fn reset_password(
    passwords: Passwords<User>,
    Valid(form): Valid<ResetPassword>,
) -> laravel::Result<Redirect> {
    passwords.reset(&form.email, &form.token, &form.password).await?;

    Ok(redirect!(auth::show_login).with("status", "Your password has been reset."))
}
```

请将邮箱字段设为只读并加上 `autocomplete="username"`，以便密码管理器为该账号保存新密码。

`reset` 会校验重置令牌、保存新密码并返回该用户。每个重置令牌仅限单次使用，有效期为 60 分钟。如果重置令牌无效或已过期，`reset` 会在 `email` 字段上返回内容为 `"This password reset token is invalid."` 的验证错误，因此请确保界面上展示了该字段的错误信息。与[修改密码](authentication.md#changing-a-password)一样，重置密码也会注销用户在所有其他设备上的登录状态。

<a name="logging-in-after-a-reset"></a>
### 重置后自动登录

`reset` 不会自动登录用户。如果希望重置后直接登录用户而不是跳转到登录页，可以将 `reset` 返回的用户传给 `login`：

```rust
use laravel::auth::{Auth, Passwords};
use laravel::prelude::*;

pub async fn reset_password(
    passwords: Passwords<User>,
    auth: Auth<User>,
    Valid(form): Valid<ResetPassword>,
) -> laravel::Result<Redirect> {
    let user = passwords.reset(&form.email, &form.token, &form.password).await?;

    auth.login(&user).await?;

    Ok(redirect!(dashboard::show))
}
```

<a name="checking-a-link"></a>
### 展示表单前校验链接

用户可能会打开已过期或已使用过的链接。若想在用户输入新密码之前就给出提示，可以在重置页面调用 `validate`。它会返回匹配的用户或 `None`，且不会消耗掉重置令牌：

```rust
use laravel::auth::Passwords;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

#[laravel::auth::page(reset_password)]
pub async fn show_reset_password(
    passwords: Passwords<User>,
    Params(token): Params<String>,
    Query(ResetLink { email }): Query<ResetLink>,
) -> laravel::Result<Page> {
    if passwords.validate(&email, &token).await?.is_none() {
        return Ok(inertia::render("auth/ResetLinkExpired", props! {}));
    }

    Ok(inertia::render(
        "auth/ResetPassword",
        props! { "token" => token, "email" => email },
    ))
}
```

<a name="customizing-the-reset-email"></a>
## 自定义重置邮件

默认情况下，Laravel 使用内置的 `laravel::auth::ResetPasswordEmail` 可邮寄类发送密码重置链接，主题为 `"Reset your password"`，并使用 Laravel 的[邮件组件](mail.md#mail-components)渲染。

如果只想调整邮件措辞或排版而无需编写自定义可邮寄类，可以将 `resources/views/auth/reset-password.html` 复制到应用中的 `resources/views/vendor/laravel/auth/reset-password.html` 并按品牌风格编辑。该模板会收到表示重置链接的 `url` 和表示过期分钟数的 `minutes`。

若要发送自定义的[可邮寄类](mail.md#writing-mailables)（例如按姓名问候用户的 `ResetYourPassword` 邮件），请调用 `send_reset_link_with`。它会生成重置令牌，并将用户和令牌传给你的闭包，以便你构建链接并入队发送邮件。由于每个重置令牌都与传入的邮箱地址绑定，请务必在链接中包含同一个邮箱地址：

```rust
use laravel::auth::Passwords;
use laravel::mail;
use laravel::prelude::*;

pub async fn send_reset_link(
    passwords: Passwords<User>,
    Valid(form): Valid<ForgotPassword>,
) -> laravel::Result<Redirect> {
    passwords
        .send_reset_link_with(&form.email, async |user, token| {
            let url = route!(show_reset_password, token = &token, email = &form.email)?;

            mail::to(&user).queue(ResetYourPassword { name: user.name.clone(), url }).await
        })
        .await?;

    Ok(
        Redirect::back()
            .with("status", "If that email has an account, we've sent it a reset link."),
    )
}
```

由于拥有重置令牌即可修改用户密码，切勿将其存入未加密的存储中。请使用 `mail::to(..).queue(..)` 将邮件入队（它会自动加密队列中的邮件），而不要将重置令牌放入普通的[队列任务](queues.md)中。

<a name="testing"></a>
## 测试

要测试密码重置，请先[模拟邮件系统](mail.md#testing)，从入队的 `ResetPasswordEmail` 中读取 `token`，然后用它提交重置表单：

```rust
use app::models::User;
use laravel::auth::ResetPasswordEmail;
use laravel::mail;
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_can_reset_their_password(app: Application) -> laravel::Result<()> {
    let mail = mail::fake();
    let user = User::factory().create().await?;

    app.post("/forgot-password")
        .form([("email", user.email.as_str())])
        .await
        .assert_redirect();

    let emails = mail.queued::<ResetPasswordEmail>();
    let token = &emails[0].mailable().token;

    app.post("/reset-password")
        .form([
            ("token", token.as_str()),
            ("email", user.email.as_str()),
            ("password", "new-password"),
            ("password_confirmation", "new-password"),
        ])
        .await
        .assert_redirect_to(route!(auth::show_login)?);

    Ok(())
}
```
