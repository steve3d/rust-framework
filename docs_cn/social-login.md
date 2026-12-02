# 社交登录

- [简介](#introduction)
- [配置](#configuration)
    - [Google](#google)
    - [GitHub](#github)
    - [Microsoft](#microsoft)
- [准备 users 数据表](#preparing-your-users-table)
- [身份认证](#authentication)
    - [路由](#routing)
    - [登录用户](#logging-the-user-in)
    - [关联已有账号](#linking-existing-accounts)
    - [用户取消授权时](#when-the-user-cancels)
    - [权限作用域与可选参数](#access-scopes-and-optional-parameters)
- [获取用户详情](#retrieving-user-details)
    - [限制仅限本组织成员登录](#restricting-logins-to-your-organization)
- [添加自定义提供方](#adding-providers)
    - [从提供方 API 读取用户资料](#reading-profiles-from-the-providers-api)
- [测试](#testing)

<a name="introduction"></a>
## 简介

允许用户使用已有的 Google、GitHub 或 Microsoft 账号登录，可以省去重新创建密码的麻烦。你也可以[添加其他提供方](#adding-providers)，例如 GitLab、Discord 或企业自建的 OAuth 服务器。`laravel::auth::social` 模块负责处理 OAuth 重定向、状态校验以及用户资料查询，并返回用户的提供方 ID、姓名和邮箱地址，方便你的应用按需存储数据并通过 [`Auth`](authentication.md#logging-in-a-user-you-already-have) 完成登录。

由于社交登录会将 OAuth 状态存储在 [Session 会话](session.md)中，请务必将其路由注册在 `web` 中间件组内。

<a name="configuration"></a>
## 配置

在用户使用某个提供方登录之前，你需要先在该提供方的开发者控制台创建一个 OAuth 应用。控制台会分配一个客户端 ID（Client ID）和客户端密钥（Client Secret），请将它们添加到 `.env` 文件中。只需添加你的应用实际提供的登录方式：

```ini
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
```

创建应用时，控制台还会要求填写回调 URL（Callback URL），即用户同意授权后提供方将用户跳转回来的地址。Laravel 默认期望的回调路径为应用域名下的 `/auth/{provider}/callback`，例如 `https://example.com/auth/google/callback`。进行本地开发时，也请一并注册 `http://localhost:8000/auth/google/callback`。

如需使用其他回调 URL，可将 `GOOGLE_REDIRECT_URI`、`GITHUB_REDIRECT_URI` 或 `MICROSOFT_REDIRECT_URI` 设置为你在提供方注册的地址，并确保你的[回调路由](#routing)使用相同路径。如果只填写路径部分，则会基于应用 URL 进行解析：

```ini
GOOGLE_REDIRECT_URI=/login/google/callback
```

<a name="google"></a>
### Google

在 [Google Cloud 控制台](https://console.cloud.google.com/apis/credentials)中创建一个类型为 **Web 应用（Web application）** 的 **OAuth 客户端 ID**，并将你的回调 URL 添加到 **已获授权的重定向 URI（Authorized redirect URIs）** 中。

<a name="github"></a>
### GitHub

在 GitHub 设置中打开 **Developer settings**，然后进入 **OAuth Apps** 创建一个新应用，其中的 **Authorization callback URL** 即为你的回调 URL。

如果贵公司使用的是 GitHub Enterprise Server，请改为在该服务器上创建 OAuth 应用，并将 `GITHUB_URL` 设置为你的服务器地址。Laravel 会将用户引导至该地址进行登录，并从其 `/api/v3` 接口读取用户资料：

```ini
GITHUB_URL=[https://github.example.com](https://github.example.com)
```

<a name="microsoft"></a>
### Microsoft

在 Microsoft Entra 管理中心打开 **应用注册（App registrations）** 并注册一个新应用。将你的回调 URL 添加为 **Web** 类型的重定向 URI，然后在 **证书和密码（Certificates & secrets）** 下创建一个客户端密钥。

你选择的**受支持的账户类型（Supported account types）** 必须与 `MICROSOFT_TENANT` 保持一致：

| `MICROSOFT_TENANT` | 允许登录的用户范围 |
| --- | --- |
| `common` | 任何拥有工作、学校或个人 Microsoft 账号的用户（默认值） |
| `organizations` | 任何拥有工作或学校账号的用户 |
| `consumers` | 任何拥有个人 Microsoft 账号的用户 |
| 租户 ID（Tenant ID） | 仅限该特定组织内的成员 |

在 **令牌配置（Token configuration）** 中，向 ID 令牌添加 `xms_edov` 可选声明。该声明用于确认工作或学校账号的邮箱地址已通过 Microsoft 验证；缺少该声明时，Laravel 会将这些邮箱视为未验证，从而不会将它们[关联到已有用户](#linking-existing-accounts)。个人 Microsoft 账号无需配置此声明。

<a name="preparing-your-users-table"></a>
## 准备 users 数据表

你的 `users` 表需要 `provider` 和 `provider_id` 两列来存储用户关联的社交账号，同时需要将 `password` 列设为可空，以支持无密码注册的用户。下面这段迁移会更新默认的 `users` 表：

```rust
// database/migrations/2026_11_06_120000_add_social_login_to_users_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .alter("users", |table| {
            table.string("password").nullable().change();
            table.string("provider").nullable();
            table.string("provider_id").nullable();

            table.unique(["provider", "provider_id"]);
        })
        .await
}
```

接着在 `User` 模型中添加对应字段，并将密码类型改为 `Option`。`Provider` 字段用于存储提供方名称，例如 `google` 或 `github`：

```rust
// src/models/user.rs
use laravel::auth::social::Provider;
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
    pub password: Option<PasswordHash>,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
    pub provider: Option<Provider>,
    pub provider_id: Option<String>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
```

拥有密码的用户依然可以正常使用原有的登录表单。通过社交提供方注册的用户，在通过[密码重置](passwords.md)设置密码之前无法使用表单登录。

<a name="authentication"></a>
## 身份认证

<a name="routing"></a>
### 路由

使用社交提供方登录需要两个路由：一个将用户跳转至提供方，另一个在用户授权返回时接收回调。借助 `{provider}` 参数，只需一对路由即可服务所有提供方。将它们添加到 `src/routes/web.rs` 的 [`RedirectIfAuthenticated`](authentication.md#pages-for-guests-only) 中间件组中，与其他仅限访客访问的页面放在一起：

```rust
use laravel::auth::RedirectIfAuthenticated;
use laravel::prelude::*;

use crate::http::handlers::social;

pub fn routes(route: &mut Router) {
    route.middleware(RedirectIfAuthenticated).group(|route| {
        route.get("/auth/{provider}/redirect", social::redirect);
        route.get("/auth/{provider}/callback", social::callback);
    });
}
```

重定向处理器会将提供方参数传给 `social::redirect`，由其将用户引导至提供方的登录页面：

```rust
// src/http/handlers/social.rs
use laravel::auth::social::{self, Provider};
use laravel::prelude::*;

pub async fn redirect(Params(provider): Params<Provider>) -> laravel::Result<Redirect> {
    social::redirect(provider)
}
```

`social::redirect` 支持 `google`、`github`、`microsoft` 以及[你自己添加的提供方](#adding-providers)名称。URL 中出现其他名称时会返回 `404`。如果某个提供方尚未配置客户端 ID 和密钥，同样会返回 `404`，并在日志中记录一条警告，指明缺失的环境变量名称。

在登录页面中添加指向重定向路由的链接。Inertia 的 `<Link>` 与普通 `<a>` 标签同样适用。当使用 `<Link>` 发起访问时，`social::redirect` 会指示 Inertia 通过完整页面加载离开当前应用，因为后台异步请求无法跟随重定向跳转到外部提供方：

```tsx
import { Link } from "@inertiajs/react";

<Link href="/auth/google/redirect">使用 Google 登录</Link>
<Link href="/auth/microsoft/redirect">使用 Microsoft 登录</Link>
```

<a name="logging-the-user-in"></a>
### 登录用户

用户同意授权后，提供方会将其重定向回你的回调路由。`social::user` 会校验回调状态是否与当前 Session 会话中的登录请求匹配，并从提供方获取用户资料。下面的回调处理器会在首次登录时创建账号并登录用户：

```rust
use laravel::auth::Auth;
use laravel::auth::social::{self, Provider};
use laravel::model::{create, update};
use laravel::prelude::*;

use crate::http::handlers::{dashboard, login};
use crate::models::User;

pub async fn callback(
    Params(provider): Params<Provider>,
    auth: Auth<User>,
) -> laravel::Result<Redirect> {
    let profile = social::user(provider).await?;

    let Some(user) = find_or_create_user(&profile).await? else {
        return Ok(
            redirect!(login::show)
                .with("status", "We couldn't confirm your email address."),
        );
    };

    auth.login(&user).remember(true).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}

async fn find_or_create_user(profile: &social::User) -> laravel::Result<Option<User>> {
    let linked = User::first_where(
        User::provider.eq(&profile.provider) & User::provider_id.eq(&profile.id),
    )
    .await?;

    if linked.is_some() {
        return Ok(linked);
    }

    let Some(email) = profile.verified_email() else {
        return Ok(None);
    };

    if let Some(mut user) = User::first_where(User::email.eq(email)).await? {
        if user.email_verified_at.is_none() {
            update!(user { password: None, email_verified_at: laravel::now() }).await?;
        }

        if user.provider.is_none() {
            update!(user { provider: &profile.provider, provider_id: &profile.id }).await?;
        }

        return Ok(Some(user));
    }

    let user = create!(User {
        name: profile.name.as_deref().unwrap_or(email),
        email,
        email_verified_at: laravel::now(),
        provider: &profile.provider,
        provider_id: &profile.id,
    })
    .await?;

    Ok(Some(user))
}
```

该处理器会根据用户在提供方处的 ID 查找回访用户；即使用户在提供方修改了邮箱地址，该 ID 也会保持不变。请始终优先通过 `profile.provider` 和 `profile.id` 查找用户，切勿仅凭邮箱地址查找。

由于提供方已确认新用户的邮箱地址，处理器会将其标记为已验证，用户也不会再收到[验证邮件](verification.md)。如果提供方未返回已验证的邮箱，处理器会将用户跳转回登录页并附带提示信息。

<a name="linking-existing-accounts"></a>
### 关联已有账号

先前通过密码注册的用户之后可能会点击**使用 Google 登录**。上述处理器会通过邮箱地址查找到该账号，将其与 Google 账号关联，并完成登录。

在关联一个邮箱从未验证过的账号之前，处理器会先清除该账号的密码。如果没有这一步，攻击者就可以先用他人邮箱和自己设定的密码注册账号，等真正的所有者通过 Google 登录后，再用此前设定的密码登录该账号。清除密码还会使所有已有的 Session 会话和“记住我”Cookie 失效。由于提供方已验证该邮箱的所有权，处理器会将其标记为已验证；如果用户日后需要密码，可以通过[密码重置](passwords.md)重新设置。

请仅通过 `verified_email` 返回的邮箱地址进行账号关联。只有当提供方确认用户拥有该邮箱时，该方法才会返回邮箱地址。未验证的邮箱可能属于任何人——例如，任意 Microsoft 组织的管理员都可以将你的用户的邮箱地址分配给其名下的某个账号，若凭未验证邮箱进行关联，对方就能以你的用户身份登录。

如果你获取邮箱只是为了界面展示或联系用户，而非用于账号关联，可以读取 `profile.email`。即使邮箱未验证，它也会提供地址，并通过 `verified` 字段标明提供方是否已确认所有权。

<a name="when-the-user-cancels"></a>
### 用户取消授权时

当用户在提供方的授权页面点击拒绝时，`social::user` 会返回 `social::Error::Denied`；如果直接用 `?` 向上传播，系统会响应 `403`。若希望改为将用户重定向回登录页，可以在回调处理器中对结果进行模式匹配：

```rust
let profile = match social::user(provider).await {
    Ok(profile) => profile,
    Err(social::Error::Denied) => return Ok(redirect!(login::show)),
    Err(error) => return Err(error.into()),
};
```

其余错误可通过 `?` 继续向上传播。当回调状态与当前 Session 会话中发起的登录不匹配时（例如重新打开旧的回调 URL），`Error::InvalidState` 会返回 `403`。当提供方返回错误或不可信的响应时，`Error::Provider` 会返回 `502`，Laravel 会自动记录错误详情。

<a name="access-scopes-and-optional-parameters"></a>
### 权限作用域与可选参数

默认情况下，每个提供方都会请求用户的个人资料和邮箱地址。如需请求更多权限（例如访问用户的 GitHub 仓库），可以先调用 `social::provider`，在重定向之前追加作用域。追加的作用域会与默认作用域合并：

```rust
use laravel::auth::social::{self, Provider};
use laravel::prelude::*;

pub async fn connect_github() -> laravel::Result<Redirect> {
    social::provider(Provider::GITHUB).scopes(["repo"]).redirect()
}
```

部分提供方支持在重定向时传入其他参数。例如，传递 `prompt=select_account` 可让 Google 和 Microsoft 强制显示账号选择器，即使用户当前只登录了一个账号：

```rust
social::provider(Provider::GOOGLE).with([("prompt", "select_account")]).redirect()
```

社交登录会自动设置 `state`、`scope`、`redirect_uri` 等内部参数；如果通过 `with` 传入这些保留参数，程序将会 panic。请使用 `scopes` 方法请求权限作用域。

<a name="retrieving-user-details"></a>
## 获取用户详情

`social::user` 返回一个 `social::User` 结构体，包含提供方返回的用户资料字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `provider` | `Provider` | 用户登录所使用的提供方 |
| `id` | `String` | 用户在提供方处的稳定唯一 ID |
| `name` | `Option<String>` | 用户的完整姓名 |
| `nickname` | `Option<String>` | 用户的用户名，例如 GitHub 用户名（Google 和 Microsoft 为 `None`） |
| `email` | `Option<Email>` | 邮箱地址（`email.address`）以及提供方是否已验证（`email.verified`） |
| `avatar` | `Option<String>` | 用户的头像 URL（Microsoft 为 `None`） |
| `token` | `Token` | 用于代表用户调用提供方 API 的 OAuth 访问令牌 |
| `raw` | `serde_json::Value` | 提供方返回的原始声明或资料负载 |

`Token` 结构体保存了 OAuth 凭证信息：`access`（`String`）、`refresh`（`Option<String>`）、`expires_at`（`Option<Timestamp>`）以及 `scopes`（`Vec<String>`）。如果后续需要调用提供方的 API，请将 `Token` 存储在[加密列](encryption.md#encrypted-lists-and-structs)中：

```rust
// src/models/user.rs
use laravel::auth::social::Token;
use laravel::crypt::Encrypted;
use laravel::model::model;

#[model]
pub struct User {
    pub id: i64,
    // ...
    #[serde(skip)]
    pub github_token: Option<Encrypted<Token>>,
}
```

在回调中保存 `profile.token`，之后在需要调用提供方 API 时读取 `token.access` 即可：

```rust
use laravel::http::client;
use laravel::model::update;

// 在回调中保存加密后的令牌……
update!(user { github_token: profile.token }).await?;

// 之后读取解密后的令牌以调用提供方 API……
if let Some(token) = &user.github_token {
    let repos = client::get("[https://api.github.com/user/repos](https://api.github.com/user/repos)")
        .token(&token.access)
        .await?;
}
```

对于提供方返回的其他信息，可以在回调中读取 `raw`。对于 Google 和 Microsoft，`raw` 保存了用户 ID 令牌的声明内容；对于 GitHub，则保存了 GitHub `/user` 接口的响应，其中包含用户所属公司等信息：

```rust
let company = profile.raw["company"].as_str();
```

<a name="restricting-logins-to-your-organization"></a>
### 限制仅限本组织成员登录

若要仅允许贵组织的 Microsoft 账号登录，请将 [`MICROSOFT_TENANT`](#microsoft) 设置为你的租户 ID，Microsoft 便会拒绝其他所有用户。

Google 则需要在 `social::user` 返回用户资料后，在回调处理器中进行校验。Google Workspace 账号会在 `hd` 声明中携带所属域名，而个人账号没有该字段：

```rust
laravel::abort_if(profile.provider == Provider::GOOGLE && profile.raw["hd"] != "example.com", 403)?;
```

你也可以向 [`with`](#access-scopes-and-optional-parameters) 传入 `("hd", "example.com")`，让 Google 的账号选择器仅展示贵组织的账号。不过即便如此，仍需保留上述校验，因为任何人都可以手动从 URL 中移除该参数。

<a name="adding-providers"></a>
## 添加自定义提供方

如果用户通过 Laravel 未内置的服务登录（例如 GitLab、Okta 或 Keycloak），你可以以任意名称注册自己的 OAuth 2.0 提供方。注册完成后，`social::redirect`、`social::user` 和 `social::fake` 都会像支持 `google` 一样接受该名称，本页中的路由、回调处理器及测试代码均无需修改即可直接使用。请像配置 Google 一样，在提供方后台将 `/auth/gitlab/callback` 注册为回调 URL。

Laravel 会自动为自定义提供方处理 OAuth 状态校验、PKCE、Session 会话验证以及令牌交换。

要添加提供方，请实现 `social::Driver` 特征（trait）。你的驱动需要提供授权 URL、令牌 URL 和默认作用域，并通过 `user` 方法根据签发的令牌加载用户资料。例如，下面这个 GitLab 驱动从一个字段读取服务器地址，从而同时兼容 `gitlab.com` 和自托管的 GitLab 实例：

```rust
// src/social.rs
use laravel::auth::social::{self, Driver, Profile, Tokens};

pub struct GitLab {
    pub url: String,
}

impl Driver for GitLab {
    fn authorize_url(&self) -> String {
        format!("{}/oauth/authorize", self.url)
    }

    fn token_url(&self) -> String {
        format!("{}/oauth/token", self.url)
    }

    fn scopes(&self) -> &[&str] {
        &["openid", "profile", "email"]
    }

    async fn user(&self, tokens: &Tokens<'_>) -> Result<Profile, social::Error> {
        tokens.user_info(format!("{}/oauth/userinfo", self.url)).await
    }
}
```

`tokens.user_info` 会从 OpenID Connect 的用户信息端点获取资料（GitLab、Okta、Keycloak 和 Auth0 均提供该端点）。它会自动将 `sub` 映射为 `id`、`preferred_username` 映射为 `nickname`、`picture` 映射为 `avatar`，并将 `name`、`email` 和 `email_verified` 映射到同名字段；同时将所有原始声明保留在 `raw` 中，以便你读取诸如 GitLab 的 `groups` 等额外字段。请在 `scopes` 中包含 `openid` 作用域，以确保提供方返回这些标准声明。

你可以为服务器地址创建一个独立的[配置节](configuration.md#your-own-config-sections)，与其他服务配置放在一起，这样每个环境都可以在 `.env` 中进行设置：

```rust
// src/config/services.rs
use laravel::config::Section;

#[derive(Debug, Clone, Section)]
pub struct GitLabConfig {
    #[env("GITLAB_URL", default = "[https://gitlab.com](https://gitlab.com)")]
    pub url: String,
}
```

随后在 `src/app.rs` 中以对应名称注册该驱动。传给 `social().extend` 的闭包会接收应用配置，因此可以直接读取上述配置节：

```rust
// src/app.rs
use crate::config::services::GitLabConfig;
use crate::social::GitLab;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_services(|app| {
            [invalid URL]().extend("gitlab", |config| GitLab {
                url: config.section::<GitLabConfig>().url.clone(),
            });
        })
        // ...
}
```

Laravel 会根据提供方名称从对应的环境变量中读取客户端 ID 和密钥（连字符 `-` 会被替换为下划线 `_`，例如 `gitlab-work` 会读取 `GITLAB_WORK_CLIENT_ID`）：

```ini
GITLAB_URL=[https://gitlab.example.com](https://gitlab.example.com)
GITLAB_CLIENT_ID=
GITLAB_CLIENT_SECRET=
```

在同时配置好这两项凭证之前，该提供方的路由会返回 `404` 并在日志中警告缺失的环境变量。如需为单次登录请求额外的作用域，可将其传入 [`scopes`](#access-scopes-and-optional-parameters)。

如果以 `google`、`github` 或 `microsoft` 作为名称注册提供方，将会替换 Laravel 内置的对应驱动。如果你是在[扩展包](packages.md)中提供驱动，请改为在服务提供者的 `register` 方法中调用 `[invalid URL]().extend(..)`。由于应用层的注册逻辑在扩展包之后执行，应用始终可以通过同名注册来覆盖扩展包提供的驱动。

> [!WARNING]
> `verified_email` 信任提供方返回的 `email_verified` 声明。在由他人管理的提供方（例如客户的 Okta 组织）上，由该管理员决定哪些邮箱地址被视为已验证。请仅通过你信任其管理员的提供方来执行基于邮箱的[已有账号关联](#linking-existing-accounts)。

<a name="reading-profiles-from-the-providers-api"></a>
### 从提供方 API 读取用户资料

部分提供方返回的是自定义 JSON 格式，而非 OpenID Connect 标准声明。例如，Discord 将用户名存放在 `username` 中，并在 `verified` 中标记邮箱是否已验证。对于像 Discord 这样的提供方，可在 `user` 方法中使用 [HTTP 客户端](http-client.md)获取用户资料，并将其字段映射到 `social::Profile`：

```rust
// src/social.rs
use laravel::auth::social::{self, Driver, Email, Profile, Tokens};
use laravel::http::client;
use serde_json::Value;

pub struct Discord;

impl Driver for Discord {
    fn authorize_url(&self) -> String {
        "[https://discord.com/oauth2/authorize](https://discord.com/oauth2/authorize)".to_owned()
    }

    fn token_url(&self) -> String {
        "[https://discord.com/api/oauth2/token](https://discord.com/api/oauth2/token)".to_owned()
    }

    fn scopes(&self) -> &[&str] {
        &["identify", "email"]
    }

    async fn user(&self, tokens: &Tokens<'_>) -> Result<Profile, social::Error> {
        let user: Value = client::get("[https://discord.com/api/users/@me](https://discord.com/api/users/@me)")
            .token(tokens.access_token())
            .ensure_successful()
            .await
            .and_then(|response| response.json())
            .map_err(|error| social::Error::Provider([invalid URL]_string()))?;

        Ok(Profile {
            id: user["id"].as_str().unwrap_or_default().to_owned(),
            name: user["global_name"].as_str().map(str::to_owned),
            nickname: user["username"].as_str().map(str::to_owned),
            email: user["email"].as_str().map(|address| Email {
                address: [invalid URL]_owned(),
                verified: user["verified"] == true,
            }),
            avatar: None,
            raw: user,
        })
    }
}
```

Laravel 会将提供方名称和访问令牌附加到你的 `Profile` 上，构建出由 `social::user` 返回的 `social::User`。如果 `user` 返回错误或空的 `id`，Laravel 会以 `502` 响应终止登录并报告错误。由于[账号关联](#linking-existing-accounts)依赖邮箱验证状态，请仅在提供方明确报告邮箱已验证时才将 `verified` 设为 `true`。

如果某个提供方像 Google 一样在返回访问令牌的同时附带了 OpenID Connect ID 令牌，你可以使用 `[invalid URL]_token()` 解码其声明，而无需再额外调用 API。Laravel 会验证该 ID 令牌是否签发给你的客户端 ID，而你的 `user` 方法还应校验其中的 `iss`（签发者）声明。

<a name="testing"></a>
## 测试

测试代码不应真正去登录 Google。只要持有 `social::fake()` 返回的句柄，它就会替换所有提供方。在此期间，`social::redirect` 会将用户跳转到模拟 URL，而 `social::user` 会直接返回你指定的数据，无需请求外部提供方或校验 Session 会话。

你可以使用 `social::User::fake` 构造模拟用户，并传入该用户在提供方处的 ID：

```rust
use laravel::auth::social::{self, Provider};
use laravel::testing::prelude::*;

#[laravel::test]
async fn people_can_sign_up_with_google(app: Application) {
    let social = social::fake().with(
        Provider::GOOGLE,
        social::User::fake("google-123")
            .name("Taylor Otwell")
            .verified_email("taylor@laravel.com"),
    );

    app.get("/auth/google/redirect").await.assert_redirect();

    social.assert_redirected(Provider::GOOGLE);

    let response = app.get("/auth/google/callback").await;

    response.assert_redirect_to("/dashboard");

    app.get("/dashboard").with_cookies_from(&response).await.assert_ok();

    app.assert_database_has(
        "users",
        json!({ "email": "taylor@laravel.com", "provider_id": "google-123" }),
    ).await;
}
```

A fake user's `raw` is `null`——模拟用户的 `raw` 默认为 `null`，因此读取 `raw` 的代码（例如 [`hd` 校验](#restricting-logins-to-your-organization)）会因找不到对应声明而拒绝该用户。可以使用 `raw` 为模拟用户提供提供方本应返回的声明：

```rust
let _social = social::fake().with(
    Provider::GOOGLE,
    social::User::fake("google-123")
        .verified_email("taylor@example.com")
        .raw(json!({ "hd": "example.com" })),
);
```

如需测试携带未验证邮箱登录的用户，请使用 `unverified_email` 替代 `verified_email`。如需测试用户取消授权的场景，请使用 `denied`。以下测试用于验证[用户取消授权时](#when-the-user-cancels)的回调逻辑，确认其会将用户重定向回登录页：

```rust
let _social = social::fake().denied(Provider::MICROSOFT);

app.get("/auth/microsoft/callback").await.assert_redirect_to("/login");
```

`social::fake()` 同样支持[你自己添加的提供方](#adding-providers)名称，例如 `.with("gitlab", social::User::fake("1234"))`。
