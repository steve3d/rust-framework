# Session 会话

- [简介](#introduction)
    - [配置](#configuration)
    - [数据库 Session 表](#the-database-session-table)
    - [Redis Session](#redis-sessions)
- [与 Session 交互](#interacting-with-the-session)
    - [获取数据](#retrieving-data)
    - [存储数据](#storing-data)
    - [闪存数据](#flash-data)
    - [删除数据](#deleting-data)
    - [重新生成 Session ID](#regenerating-the-session-id)
- [自定义 Session 存储驱动](#session-stores-of-your-own)
- [测试](#testing)

<a name="introduction"></a>
## 简介

由于 HTTP 协议是无状态的，Session 提供了一种在多个请求之间保存用户信息的方式。例如，Session 可以记录当前登录的用户、保存用户选择的配色主题，或在重定向之间传递状态提示消息。

Laravel 的 `StartSession` 中间件会在每次请求开始时加载 Session，并在响应发送前保存它。由于 `web` [中间件组](middleware.md#middleware-groups)默认包含 `StartSession`，因此 `src/routes/web.rs` 中的每条路由都能自动使用 Session。而 `src/routes/api.rs` 中的路由是无状态的，不会启动 Session。

<a name="configuration"></a>
### 配置

`SESSION_DRIVER` 环境变量用于配置 Laravel 将 Session 数据存储在何处。新应用默认使用 `database` 驱动，这是大多数应用的理想选择，因为所有服务器都可以共享同一份 Session 数据，且数据在重新部署后依然保留。

Laravel 内置了以下几种 Session 驱动：

- `database`：将 Session 存储在数据库的[数据表](#the-database-session-table)中。
- `redis`：将 Session 存储在 [Redis / Valkey](#redis-sessions) 中。
- `file`：将 Session 存储在磁盘的 `storage/framework/sessions` 目录中。
- `cookie`：将 Session 存储在加密后的 Cookie 中，无需服务端存储。当未设置 `SESSION_DRIVER` 时默认使用此驱动。
- `memory`：将 Session 存储在内存中并在服务器重启时清空，非常适合用于测试。

Session 会在无活动 `SESSION_LIFETIME` 分钟后过期（默认为 120 分钟）。`cookie` 驱动始终会对 Session 数据加密；如果希望其他驱动存储的 Session 数据也进行加密，请设置 `SESSION_ENCRYPT=true`：

```ini
SESSION_DRIVER=database
SESSION_LIFETIME=120
SESSION_ENCRYPT=false
```

你还可以使用以下环境变量自定义 Session Cookie 本身，不过默认值对绝大多数应用来说已经足够：

| 变量 | 设置项 | 默认值 |
| --- | --- | --- |
| `SESSION_COOKIE` | Cookie 名称 | 应用名拼接形式，如 `my_app_session` |
| `SESSION_DOMAIN` | Cookie 的 `Domain` 属性 | 无 |
| `SESSION_SECURE_COOKIE` | 是否仅通过 HTTPS 发送 Cookie | 当 `APP_URL` 为 `https` 时开启 |
| `SESSION_SAME_SITE` | Cookie 的 `SameSite` 属性 | `lax` |
| `SESSION_EXPIRE_ON_CLOSE` | 浏览器关闭时是否立即结束 Session | `false` |

只要 Session 数据量较小，`cookie` 驱动就能良好运行。但浏览器会忽略超过 4 KB 的 Cookie，且该大小限制包含了表单验证失败后闪存的旧输入与错误信息，因此单个较长的文本字段就可能撑爆 Cookie。在调试模式和测试中，超出 Cookie 大小上限的 Session 会导致请求失败。如果遇到此限制，请减少存入 Session 的数据，或切换到 `database` / `redis` 驱动。

<a name="the-database-session-table"></a>
### 数据库 Session 表

`database` 驱动将 Session 存储在 `sessions` 表中。新应用已在初始迁移中与 `users` 表一并创建了该表。如果你的应用中还没有这张表，可以新建一个仅包含 `session::table!` 宏的[迁移文件](migrations.md)来创建它：

```rust
// database/migrations/2026_01_01_000000_create_sessions_table.rs
laravel::session::table!();
```

如果你想调整表结构（例如由于用户表使用 UUID 作为主键而需要将 `user_id` 改为存储 UUID），可以把宏展开为对应的迁移代码并进行编辑。对于 UUID，请使用 `table.uuid("user_id")` 定义：

```rust
// database/migrations/2026_01_01_000000_create_sessions_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("sessions", |table| {
            table.string("id").primary();
            table.big_integer("user_id").nullable().index();
            table.string("ip_address").length(45).nullable();
            table.text("user_agent").nullable();
            table.long_text("payload");
            table.timestamp("last_activity").index();
        })
        .await
}
```

每条记录都会保存最近一次请求中已登录用户的 ID、IP 地址和 User-Agent，方便你向用户展示活跃设备列表。

默认情况下，`database` 驱动使用默认[数据库连接](database.md#configuration)和名为 `sessions` 的表。如需指定其他连接或表名，请设置 `SESSION_CONNECTION` 或 `SESSION_TABLE`。

你无需手动安排清理任务，因为 Laravel 会通过[概率抽奖（Lottery）](lottery.md)在每 100 次请求中随机抽取 2 次自动清理过期记录。若要自定义清理概率，请在 `src/config/session.rs` 中设置 `lottery` 字段：

```rust
// src/config/session.rs
use laravel::config::session::Session;
use laravel::config::{self, Env};
use laravel::lottery::Lottery;

#[config::section]
fn session(env: &Env) -> Session {
    Session {
        lottery: Lottery::odds(1, 50),
        ..Session::from_env(env)
    }
}
```

<a name="redis-sessions"></a>
### Redis Session

若要将 Session 存储在 Redis 中，请在 `Cargo.toml` 中为 `laravel-rust` 启用 `redis` Cargo feature：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["database-postgres", "redis"] }
```

然后在 `.env` 文件中选择 `redis` 驱动：

```ini
SESSION_DRIVER=redis
```

该驱动默认使用你的默认 [Redis 连接](redis.md#configuration)，或者由 `SESSION_CONNECTION` 指定的连接。Redis 会自动过期闲置的 Session；并且默认情况下 Session 使用与缓存不同的 Redis 数据库，因此清空缓存不会导致用户掉线。

<a name="interacting-with-the-session"></a>
## 与 Session 交互

要在处理器中读写 Session 数据，只需接收 `Session` 参数。`Session` 已包含在 [prelude](prelude.md) 中：

```rust
use laravel::prelude::*;

pub async fn show(session: Session) -> String {
    let theme: Option<String> = session.get("theme");

    format!("You're using the {} theme", theme.as_deref().unwrap_or("light"))
}
```

路由中间件同样可以接收 `Session` 参数。如果在未运行 `StartSession` 的路由（如 `api` 路由）上接收 `Session`，请求会返回服务端错误。如果处理器已经接收了 `Request` 参数，或者可能运行在没有 Session 的路由上，请改用 `request.session()`，它会返回 `laravel::Result<&Session>`。

> [!NOTE]
> Laravel 会在处理器返回后、发送响应体之前保存 Session。如果你返回的是[流式响应](responses.md#streamed-responses)，请务必在返回流之前在处理器中完成所有 Session 修改。

<a name="retrieving-data"></a>
### 获取数据

`get` 方法从 Session 中读取指定键，并反序列化为你请求的类型。如果键不存在或存储的值与目标类型不匹配，则返回 `None`。你可以使用“点”表示法读取嵌套值：

```rust
let theme: Option<String> = session.get("settings.theme");

let locale: String = session.get("settings.locale").unwrap_or_else(|| "en".to_owned());
```

要检查某个键是否存在且不为 `null`，请使用 `has`；要检查键是否存在（即使其值为 `null`），请使用 `exists`：

```rust
if session.has("settings") {
    // ...
}

if session.exists("settings") {
    // ...
}
```

若要在读取一项数据的同时将其从 Session 中删除，请使用 `pull`；若要以 JSON 映射形式获取 Session 中的所有数据，请使用 `all`：

```rust
let coupon: Option<String> = session.pull("coupon");

let data = session.all();
```

<a name="storing-data"></a>
### 存储数据

要向 Session 中写入数据，请传入键名和任意实现了 `Serialize` 的值调用 `put`：

```rust
session.put("theme", "dark");
```

你也可以使用“点”表示法存储嵌套值。Laravel 会自动构建嵌套 JSON 对象，之后你可以用 `session.get("settings")` 将其整个读回为结构体（或 `serde_json::Value`）：

```rust
#[derive(Deserialize)]
pub struct Settings {
    pub theme: String,
    pub locale: String,
}

session.put("settings.theme", "dark");
session.put("settings.locale", "fr");

let settings: Option<Settings> = session.get("settings");
```

<a name="flash-data"></a>
### 闪存数据

有时你只希望将数据在 Session 中保留到下一次请求（例如表单提交后的确认提示横幅）。`flash` 方法会将值保存到当前请求和紧接着的下一次请求，之后由 Laravel 自动删除：

```rust
use laravel::prelude::*;

pub async fn store(session: Session) -> laravel::Result<Redirect> {
    // 创建文章...

    session.flash("status", "Post published!");

    Ok(Redirect::to("/posts"))
}
```

在下一次请求中，通过 `session.get("status")` 即可读取闪存的值。你也可以直接在重定向时使用 [`with`](responses.md#redirecting-with-flashed-session-data) 闪存数据：

```rust
Ok(Redirect::to("/posts").with("status", "Post published!"))
```

如果需要将闪存数据再多保留一次请求，可以调用 `reflash` 保留所有闪存项，或调用 `keep` 仅保留指定键：

```rust
session.reflash();
session.keep(["status", "error"]);
```

如果只想为当前请求临时闪存一条数据，请使用 `now`：

```rust
session.now("status", "Post published!");
```

<a name="deleting-data"></a>
### 删除数据

要从 Session 中移除单个条目，请调用 `forget`；要一次性清空 Session 中的所有数据，请调用 `flush`。调用 `flush` 会保留 Session 的 [CSRF 令牌](csrf.md)，因此用户已经打开的表单仍可正常提交：

```rust
session.forget("coupon");

session.flush();
```

<a name="regenerating-the-session-id"></a>
### 重新生成 Session ID

重新生成 Session ID 可以防止攻击者利用会话固定（Session Fixation）攻击——即在用户登录前预先在用户浏览器中植入已知的 Session ID。Laravel 的[用户认证](authentication.md)会在登录时自动重新生成 Session ID；如果你自行构建了登录流程，请手动调用 `regenerate`。现有的 Session 数据会完整保留在新的 ID 下：

```rust
session.regenerate()?;
```

当用户退出登录时，调用 `invalidate` 即可一步清空所有 Session 数据并生成新的 Session ID。如果你使用的是 Laravel 内置认证，[`auth.logout()`](authentication.md#logging-out) 已经为你调用了 `invalidate`：

```rust
session.invalidate()?;
```

`regenerate` 和 `invalidate` 都会同时生成新的 CSRF 令牌。对于 `database` 或 `redis` 这类服务端驱动，旧 Session ID 会立即失效。而 `cookie` 驱动不在服务端保存状态，旧 Session Cookie 的副本在过期前依然有效；因此，如果登出操作必须让所有端上的会话立即失效，请务必使用服务端驱动。

<a name="session-stores-of-your-own"></a>
## 自定义 Session 存储驱动

如果你需要将 Session 存储在 Laravel 内置驱动未涵盖的后端（例如 Memcached）中，可以实现 `SessionStore` trait：

```rust
use std::time::Duration;

use laravel::session::{Identity, SessionStore, Write};

pub struct MemcachedStore {
    // 你的 Memcached 客户端...
}

impl SessionStore for MemcachedStore {
    async fn read(&self, id: &str, lifetime: Duration) -> laravel::Result<Option<String>> {
        // 返回存储在该 ID 下的载荷...
        todo!()
    }

    async fn write(
        &self,
        id: &str,
        payload: String,
        lifetime: Duration,
        identity: &Identity,
        write: Write,
    ) -> laravel::Result<()> {
        // 将载荷存储在该 ID 下，并在 lifetime 后过期...
        todo!()
    }

    async fn destroy(&self, id: &str) -> laravel::Result<()> {
        // 删除存储在该 ID 下的载荷...
        todo!()
    }
}
```

Laravel 会为你处理 Session 的序列化和加密，因此你的存储后端只需原样保存每个载荷并在读取时原样返回即可：

- `read` 返回存储在指定 ID 下的载荷；如果不存在该 Session 或空闲时间已超过 `lifetime`，则返回 `None`。
- `write` 保存载荷。当 `write` 为 `Write::Existing` 时，仅在 Session 仍然存在的情况下更新记录，确保请求处理期间因登出而被销毁的 Session 保持销毁状态。`identity` 包含用户的 ID、IP 地址和 User-Agent，供需要记录这些信息的存储使用。
- `destroy` 删除指定 Session（例如在重新生成 ID 或使会话失效之后）。

还有两个可选方法：如果你的存储后端不会自动过期键，可以实现 `collect_garbage` 来清理过期 Session；如果你的存储支持按用户 ID 查找 Session，可以实现 `destroy_others` 以便在用户修改密码时注销其他设备上的会话。

实现存储后，在 `src/app.rs` 中将其注册为驱动，然后设置 `SESSION_DRIVER=memcached` 即可启用：

```rust
use laravel::prelude::*;

Application::configure()
    .with_services(|app| {
        app.sessions().extend("memcached", |_app| async { Ok(MemcachedStore {}) });
    })
```

工厂函数会收到[服务容器](container.md)，因此可以解析注册为单例的客户端等服务。扩展包也可以在其[服务提供者](packages.md#service-providers)的 `register` 方法中调用 `app.sessions().extend(...)` 注册自定义驱动。

<a name="testing"></a>
## 测试

测试默认使用 `memory` Session 驱动。使用 `with_session` 为测试请求预置 Session 数据，并使用 `assert_session_has` 和 `assert_session_missing` 断言请求结束后 Session 中留存的数据（包括闪存数据）：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn placing_an_order_uses_the_coupon(app: Application) {
    app.post("/orders")
        .with_session(json!({ "coupon": "WELCOME10" }))
        .await
        .assert_session_has("status", "Order placed!")
        .assert_session_missing("coupon");
}
```

如果只想验证 Session 中存在某个键而不断言其具体值，请使用 `assert_session_present`。关于使用自定义断言检查 Session 值或在多个请求间传递 Session 的更多内容，请参阅测试指南中的 [Cookie 与 Session](testing.md#cookies-and-sessions) 一节。
