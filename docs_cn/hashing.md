# 哈希

- [简介](#introduction)
- [配置](#configuration)
- [基本用法](#basic-usage)
    - [对密码进行哈希](#hashing-passwords)
    - [存储哈希值](#storing-hashes)
    - [验证密码是否匹配哈希值](#verifying-that-a-password-matches-a-hash)
    - [判断密码是否需要重新哈希](#determining-if-a-password-needs-to-be-rehashed)

<a name="introduction"></a>
## 简介

`laravel::hash` 模块使用 bcrypt 对用户密码进行哈希处理。bcrypt 非常适合用于密码哈希，因为你可以调节单次哈希的耗时，并随着硬件性能提升而调高成本。在密码哈希中“慢”反而是好事：攻击者每次猜测耗费的时间越长，破解泄露哈希的成本就越高。

在绝大多数应用中，你无需直接调用该模块。[用户认证](authentication.md)会自动校验并更新密码哈希，而 [`create!` 和 `update!`](models.md#creating-models) 也会自动对赋值给 `PasswordHash` 列的明文密码进行哈希。只有在模型写入之外需要生成哈希时，才需要直接调用 `hash::make`。

<a name="configuration"></a>
## 配置

默认情况下，Laravel 使用代价因子为 `12` 的 bcrypt 对密码进行哈希。你可以通过 `BCRYPT_ROUNDS` 调整工作因子（每增加 1，哈希耗时翻倍）：

```ini
BCRYPT_ROUNDS=12
```

使用 [`for_testing`](testing.md#configuring-your-tests) 运行的测试会自动降低轮数，以保持测试快速执行。

<a name="basic-usage"></a>
## 基本用法

<a name="hashing-passwords"></a>
### 对密码进行哈希

调用 `make` 即可对密码进行哈希，它会返回一个用于存入 `users` 表的 [`PasswordHash`](#storing-hashes)。下面这个注册处理器对表单提交的密码进行哈希并创建用户：

```rust
use laravel::hash::{self, Password};
use laravel::model::create;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct SignUp {
    #[validate(required, max_length(255))]
    name: String,
    #[validate(required, email)]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
}

pub async fn sign_up(Valid(form): Valid<SignUp>) -> laravel::Result<Redirect> {
    let password = hash::make(&form.password).await?;

    create!(User { name: &form.name, email: &form.email, password }).await?;

    Ok(Redirect::to("/login"))
}
```

由于 `create!` 和 `update!` 在赋值给 `PasswordHash` 列时会自动对明文密码进行哈希，上面的处理器其实可以省去 `hash::make`，直接传入 `password: &form.password`。仅在模型操作之外需要哈希时再手动调用 `hash::make`。

<a name="password-fields"></a>
#### 密码字段

在表单结构体中，请将密码字段声明为 `Password` 而非 `String`。它的 `Debug` 输出为 `Password([redacted])`，从而防止明文密码被写入日志。

`Password` 还会强制执行 bcrypt 的长度限制。bcrypt 仅使用密码的前 72 个字节，因此 `make` 会对更长的输入返回 `422` 错误；而使用 `Password` 字段则会在表单验证阶段就拦截超长输入，并在该字段上附带错误信息展示给用户。

<a name="storing-hashes"></a>
### 存储哈希值

将哈希值存储在 `PasswordHash` 字段中。[数据库查询](database.md)会将其作为文本进行绑定和读取，且它的 `Debug` 输出为 `PasswordHash([redacted])`：

```rust
use laravel::hash::PasswordHash;
use laravel::model::model;

#[model]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    #[serde(skip)]
    pub password: PasswordHash,
}
```

`PasswordHash` 未实现 `Serialize`，因此 JSON 响应绝不会意外包含密码哈希。派生 `Serialize` 的结构体必须在该字段上标注 `#[serde(skip)]`，否则无法通过编译。

<a name="verifying-that-a-password-matches-a-hash"></a>
### 验证密码是否匹配哈希值

`hash::check` 函数用于验证给定的明文密码是否与已存储的 bcrypt 哈希匹配；如果密码不匹配或哈希格式无效，则返回 `false`：

```rust
use laravel::hash;

if hash::check(&form.password, &user.password).await {
    // 密码匹配...
}
```

若要执行用户登录，请改用 [`Auth::attempt`](authentication.md#attempting-a-login)。它会为你校验密码，并且无论账号是否存在都会消耗相近的时间以防止时序攻击。

<a name="determining-if-a-password-needs-to-be-rehashed"></a>
### 判断密码是否需要重新哈希

当已存储哈希的代价因子与当前配置不同时，`needs_rehash` 会返回 `true`。请在 `check` 成功、手头仍有明文密码时立即重新哈希：

```rust
use laravel::hash;

if hash::check(&form.password, &user.password).await {
    if hash::needs_rehash(&user.password) {
        let password = hash::make(&form.password).await?;
        // 保存新的哈希值...
    }

    // 登录用户...
}
```

`Auth::attempt` 会自动完成这一步，因此当你调高 `BCRYPT_ROUNDS` 后，每位用户的密码哈希会在他们下次登录时自动升级。生成新哈希还会使该用户在[其他设备上的登录会话](authentication.md#changing-a-password)失效，因此调高轮数后，每位用户的其他设备都会被注销一次。
