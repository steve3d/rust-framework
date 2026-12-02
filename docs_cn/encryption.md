# 加密

- [简介](#introduction)
- [配置](#configuration)
    - [平滑轮换加密密钥](#gracefully-rotating-encryption-keys)
- [使用加密器](#using-the-encrypter)
    - [加密字符串值](#encrypting-a-value)
    - [解密字符串值](#decrypting-a-value)
    - [加密其他类型](#encrypting-other-types)
- [加密模型列](#encrypting-model-columns)
    - [列表与结构体](#encrypted-lists-and-structs)
    - [查询加密列](#querying-encrypted-columns)
    - [使用新密钥重新加密列](#re-encrypting-columns)

<a name="introduction"></a>
## 简介

有时你需要保存一些日后还需要还原读取的秘密数据，例如用户用于访问第三方服务的 API 令牌。此时[哈希](hashing.md)并不适用，因为你无法从哈希值还原出原始内容。`laravel::crypt` 模块使用 AES-256 加密数据，并为每份密文附加消息认证码（MAC）签名，因此任何被篡改过的数据都会解密失败。

Laravel 自身也使用该加密器来保护你的 [Cookie](cookies.md)（包括 Session Cookie），因此即使你从不直接调用该模块，整个应用也依赖它正常运行。

<a name="configuration"></a>
## 配置

加密器使用 `.env` 文件中的 `APP_KEY` 环境变量。Laravel CLI 在你[创建应用](installation.md#creating-your-application)时已经为你生成了它。如果你还没有 `.env` 文件（例如刚将项目克隆到新机器上），请运行 `key:generate` 命令，它会根据 `.env.example` 创建 `.env` 并写入一个安全的随机密钥：

```shell
laravel key:generate
```

请妥善保管该密钥。任何拥有它的人都可以解密你的加密数据、伪造 Cookie，以及生成受你应用信任的[签名 URL](urls.md#signed-urls)。

默认情况下，Laravel 使用 `AES-256-CBC` 进行加密。你可以通过 `APP_CIPHER` 选择 `AES-128-CBC`、`AES-128-GCM` 或 `AES-256-GCM`。请在生成 `APP_KEY` 之前配置加密算法，因为 AES-128 算法需要更短的密钥；事后更改加密算法会导致已有密文无法解密，即使将旧密钥列在 `APP_PREVIOUS_KEYS` 中也无济于事。

<a name="gracefully-rotating-encryption-keys"></a>
### 平滑轮换加密密钥

如果直接更换应用的密钥，所有已加密的 Cookie（包括 Session Cookie）都会失效，导致所有用户被强制登出；此前用旧密钥加密的其他数据也将无法解密。

为了避免这一问题，请将旧密钥按原先在 `APP_KEY` 中的格式列在 `APP_PREVIOUS_KEYS` 中（多个密钥用英文逗号分隔）：

```ini
APP_KEY="base64:J63qRTDLub5NuZvP+kb8YIorGS6qFYHKVo6u7179stY="
APP_PREVIOUS_KEYS="base64:2nLsGFGzyoae2ax3EF2Lyq/hH6QghBGLIq5uL+Gp8/w="
```

Laravel 始终使用当前密钥进行加密；解密时则会先尝试当前密钥，再依次尝试各个历史密钥。这样用户就能保持登录状态，此前发出的签名 URL 和密码重置链接也会继续有效。

轮换密钥的步骤是：先将当前的 `APP_KEY` 复制到 `APP_PREVIOUS_KEYS` 中，然后生成新密钥。由于 `key:generate` 默认会拒绝覆盖已有密钥，请传入 `--force` 参数：

```shell
laravel key:generate --force
```

数据库中原有的数据行在被重新写入之前仍保留旧密钥加密状态，因此在完成这些行的数据迁移之前，请保留 `APP_PREVIOUS_KEYS` 中的旧密钥。具体迁移方法请参阅[使用新密钥重新加密列](#re-encrypting-columns)。

<a name="using-the-encrypter"></a>
## 使用加密器

`laravel::crypt` 模块提供了直接加解密字符串及可序列化值的函数。如果你希望 Laravel 在模型字段上自动完成加解密，请参阅[加密模型列](#encrypting-model-columns)。

<a name="encrypting-a-value"></a>
### 加密字符串值

使用 `encrypt_string` 加密字符串。假设 `users` 表有一个存储为 `String` 字段的可空 `github_token` 列，且设置页面允许用户粘贴 GitHub 令牌。下面这个处理器会在保存前加密该令牌：

```rust
use laravel::crypt;
use laravel::model::update;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct GitHubToken {
    #[validate(required)]
    token: String,
}

pub async fn store(
    Authenticated(mut user): Authenticated<User>,
    Valid(form): Valid<GitHubToken>,
) -> laravel::Result<Redirect> {
    let github_token = crypt::encrypt_string(&form.token)?;

    update!(user { github_token: Some(github_token) }).await?;

    Ok(Redirect::to("/settings"))
}
```

<a name="decrypting-a-value"></a>
### 解密字符串值

使用 `decrypt_string` 解密字符串。如果密文无法解密（例如被篡改，或使用了已不再持有的密钥加密），它会返回错误。下面这个处理器解密上方保存的令牌，以同步用户的代码仓库：

```rust
use laravel::crypt;
use laravel::prelude::*;

pub async fn sync(user: Authenticated<User>) -> laravel::Result<Redirect> {
    let Some(encrypted) = &user.github_token else {
        return Ok(Redirect::to("/settings"));
    };

    let Ok(token) = crypt::decrypt_string(encrypted) else {
        return Ok(
            Redirect::to("/settings")
                .with("status", "Please connect your GitHub account again."),
        );
    };

    // 使用令牌调用 GitHub API...

    Ok(Redirect::to("/repositories"))
}
```

如果不需要单独处理解密失败，直接写 `crypt::decrypt_string(encrypted)?`，请求会返回服务端错误。

<a name="encrypting-other-types"></a>
### 加密其他类型

若要加密非字符串类型（如结构体），请使用 `encrypt`。它会将任何实现了 `Serialize` 的值序列化为 JSON 后加密，随后可通过 `decrypt` 还原为原类型。下面这个[社交登录](social-login.md)回调将 GitHub 签发的令牌存入可空的 `github_token` 列：

```rust
use laravel::auth::social::{self, Provider};
use laravel::crypt;
use laravel::model::update;
use laravel::prelude::*;

pub async fn github_callback(
    Authenticated(mut user): Authenticated<User>,
) -> laravel::Result<Redirect> {
    let token = social::user(Provider::GITHUB).await?.token;

    let github_token = crypt::encrypt(token)?;

    update!(user { github_token: Some(github_token) }).await?;

    Ok(Redirect::to("/repositories"))
}
```

读取该列时，需要显式指定 `decrypt` 应当返回的目标类型：

```rust
if let Some(encrypted) = &user.github_token {
    let token: social::Token = crypt::decrypt(encrypted)?;

    // 使用 token.access 调用 GitHub...
}
```

<a name="encrypting-model-columns"></a>
## 加密模型列

当需要在模型上存储敏感值（例如用户在设置页填入的第三方 API 令牌）时，可以将字段类型声明为 `Encrypted<String>`。Laravel 会在创建和更新时自动加密该值，并在加载模型时自动解密，使业务代码始终操作明文，而数据库中只存储密文。

由于密文比原始明文更长且长度不固定，请在迁移中将该列设为 `text` 类型，如 `table.text("github_token").nullable()`。然后在模型中声明该字段：

```rust
// src/models/user.rs
use laravel::crypt::Encrypted;
use laravel::model::model;

#[model]
pub struct User {
    pub id: i64,
    pub name: String,
    #[serde(skip)]
    pub github_token: Option<Encrypted<String>>,
}
```

与[密码哈希](hashing.md)一样，加密值默认也不会出现在序列化响应中。`Encrypted<T>` 的 `Debug` 输出会被脱敏为 `Encrypted([redacted])`，且它未实现 `Serialize`，因此模型必须在该字段上标注 `#[serde(skip)]` 才能通过编译。如果某个响应确实需要返回明文值，请手动传递。

创建或更新模型时可直接传入明文值。例如，下面这个处理器保存设置表单提交的 API 令牌：

```rust
use laravel::model::update;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct GitHubToken {
    #[validate(required)]
    token: String,
}

pub async fn store(
    Authenticated(mut user): Authenticated<User>,
    Valid(form): Valid<GitHubToken>,
) -> laravel::Result<Redirect> {
    update!(user { github_token: &form.token }).await?;

    Ok(Redirect::to("/settings"))
}
```

加载后的模型中保存着已解密的值。`Encrypted<String>` 可以自动解引用为 `String`（和 `&str`），并实现了 `AsRef<str>`，因此你可以直接将其传给期望 `&str` 或 `impl AsRef<str>` 的函数：

```rust
use laravel::http::client;
use laravel::prelude::*;

pub async fn sync(user: Authenticated<User>) -> laravel::Result<Redirect> {
    let Some(token) = &user.github_token else {
        return Ok(Redirect::to("/settings"));
    };

    let response = client::get("https://api.github.com/user/repos")
        .token(token)
        .await?;

    // ...

    Ok(Redirect::to("/repositories"))
}
```

加载模型时，Laravel 会先尝试用当前密钥解密，失败后再依次尝试 `APP_PREVIOUS_KEYS` 中的每个密钥。如果所有密钥都无法解密（例如使用了已丢失的旧密钥加密），查询会失败并返回指明对应列名的错误。

<a name="encrypted-lists-and-structs"></a>
### 列表与结构体

若要加密列表或映射，请将字段声明为 `Encrypted<Vec<T>>`、`Encrypted<HashMap<K, V>>` 或 `Encrypted<serde_json::Value>`，Laravel 会自动加密其 JSON 表示。下面的字段用于保存用户的双因素认证恢复码：

```rust
use laravel::crypt::Encrypted;

#[serde(skip)]
pub recovery_codes: Option<Encrypted<Vec<String>>>,
```

创建或更新时直接传入普通列表（如 `update!(user { recovery_codes: codes })`），加载后的字段会自动解引用为该列表，因此 `user.recovery_codes.as_ref().map(|codes| codes.len())` 即可统计恢复码数量。

若要加密自定义结构体，只需像普通 JSON 列一样为其派生 [`db::Json`](database.md#json-collections-and-identifiers)。下面的 `Project` 模型加密保存了每次部署后回调的 Webhook URL 和签名密钥：

```rust
use laravel::crypt::Encrypted;
use laravel::db;
use laravel::model::{model, update};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, db::Json)]
pub struct DeployHook {
    pub url: String,
    pub secret: String,
}

#[model]
pub struct Project {
    pub id: i64,
    #[serde(skip)]
    pub deploy_hook: Option<Encrypted<DeployHook>>,
}

let hook = DeployHook { url, secret };

update!(project { deploy_hook: hook }).await?;
```

[社交登录](social-login.md)中的 `Token` 类型同样可以放在 `Encrypted<Token>` 中用于存储 OAuth 令牌。`Encrypted<String>` 会直接加密原始字符串，而其他类型则会先序列化为 JSON 再加密。

<a name="querying-encrypted-columns"></a>
### 查询加密列

由于对同一个明文加密两次会产生不同的密文，数据库无法直接按加密值进行过滤。因此，强类型列（如 `User::github_token`）不提供值比较方法（`User::github_token.eq(token)` 无法编译），但 `Option` 列上的 `is_null()` 依然可用。如果需要按 API 密钥等秘密值检索记录，请在旁边单独加一个带索引的列存储其单向[哈希](hashing.md)，并改为查询该哈希列。

<a name="re-encrypting-columns"></a>
### 使用新密钥重新加密列

完成[密钥轮换](#gracefully-rotating-encryption-keys)后，数据库中已有的数据行在被重新写入前仍保持旧密钥加密。在更新操作中重新赋值给该列即可用当前密钥重新加密它，而未赋值的列则会跳过写入。在从 `APP_PREVIOUS_KEYS` 中移除旧密钥之前，可以通过 `uses_previous_key()` 找出仍需重新加密的数据行：

```rust
use laravel::console::{Console, command};
use laravel::model::update;
use laravel::stream::TryStreamExt;

use crate::models::User;

/// 使用当前密钥重新加密所有用户的 GitHub 令牌。
#[command("users:reencrypt-tokens")]
pub async fn reencrypt_tokens(console: &mut Console) -> laravel::Result<()> {
    let mut users = User::query().filter(!User::github_token.is_null()).lazy_by_id(100);

    while let Some(mut user) = users.try_next().await? {
        let Some(token) = user.github_token.clone() else {
            continue;
        };

        if token.uses_previous_key() {
            update!(user { github_token: token.into_inner() }).await?;
        }
    }

    console.success("Tokens re-encrypted.");

    Ok(())
}
```
