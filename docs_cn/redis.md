# Redis

- [简介](#introduction)
- [配置](#configuration)
    - [集群](#clusters)
- [执行命令](#running-commands)
    - [选择连接](#choosing-a-connection)
    - [其他命令与返回类型](#other-commands-and-return-types)
- [管道与事务](#pipelines-and-transactions)
    - [Lua 脚本](#lua-scripts)
- [发布 / 订阅（Pub / Sub）](#pubsub)
- [阻塞命令](#blocking-commands)
- [连接断开](#lost-connections)
- [在运行时添加连接](#adding-connections-at-runtime)

<a name="introduction"></a>
## 简介

[Redis](https://redis.io) 是一款开源的内存键值存储，支持字符串、哈希、列表、集合和有序集合，非常适合在多个应用服务器之间共享计数器、排行榜和分布式锁。Laravel 基于 [`redis`](https://docs.rs/redis) crate 提供了命名 Redis 连接，其配置方式与[数据库连接](database.md)类似。

Redis 支持通过 `redis` Cargo 特性启用，该特性默认关闭。请在你的 `Cargo.toml` 中启用它：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["redis"] }
```

未启用该特性时，`laravel::redis` 模块不会被编译。启用该特性后，还可以让[缓存](cache.md#the-redis-store)、[Session 会话](session.md#redis-sessions)和[队列](queues.md#redis)将数据存储在 Redis 中。

<a name="configuration"></a>
## 配置

应用的 Redis 设置位于 `config.redis` 中，同时也完全兼容 Valkey，包括 [Laravel Cloud](https://laravel.com/cloud) 上的托管 Laravel Valkey。它定义了两个连接：`default`（大多数代码使用）和 `cache`（缓存存储使用）。两者读取相同的环境变量，并为本地 Redis 服务器预先配置了默认值：

| 连接 | URL | 默认数据库 |
| --- | --- | --- |
| `default` | `REDIS_URL`，或 `redis://127.0.0.1:6379` | `REDIS_DB`，或 0 |
| `cache` | `REDIS_URL`，或 `redis://127.0.0.1:6379` | `REDIS_CACHE_DB`，或 1 |

缓存使用独立的数据库，因此清空缓存不会抹除你的应用数据。在 URL 中指定数据库（例如 `redis://redis.internal:6379/2` 中的 `2`）会同时应用于两个连接，因此除非你希望它们共享同一个数据库，否则请省略该部分。

URL 中还包含协议方案、主机以及认证凭据。`redis://` 通过 TCP 连接，`rediss://` 通过 TLS 连接，而 `redis+unix:///run/redis.sock` 通过 Unix 套接字连接：

```ini
REDIS_URL=rediss://app:secret@redis.internal:6380
```

对于在 URL 中具有特殊含义的字符（如 `@`、`:`、`/` 和 `#`），请进行百分号编码，例如密码 `p@ss` 应写为 `p%40ss`。

当你在 `default` 和 `cache` 之外还需要额外的 Redis 连接时，请创建一个 `src/config/redis.rs` [配置文件](configuration.md#config-files)。从已经包含这两个连接的 `Redis::from_env` 开始，并添加你的连接。以下示例在数据库 2 上添加了一个 `reports` 连接：

```rust
// src/config/redis.rs
use laravel::config::redis::{ConnectionConfig, Redis};
use laravel::config::{self, Env};

#[config::section]
fn redis(env: &Env) -> Redis {
    let mut redis = Redis::from_env(env);

    redis.add_connection(
        "reports",
        ConnectionConfig::new("redis://reports.internal:6379").database(2),
    );

    redis
}
```

然后在 `src/config/mod.rs` 中添加该文件：

```rust
mod redis;
```

默认情况下，连接使用 1 秒的连接超时时间和 5 秒的响应超时时间。你可以在 `ConnectionConfig` 上覆盖这两个值，例如 `.response_timeout(10.seconds())`。

> [!WARNING]
> 诸如 `queues:{default}` 之类的队列键以及你自己存储的键都没有应用前缀。如果你的生产环境和预发布（staging）环境共享同一个 Redis 服务器，请通过 `REDIS_DB` 和 `REDIS_CACHE_DB` 为各自指定不同的数据库。否则，一个环境的队列处理器可能会运行另一个环境的任务。

<a name="clusters"></a>
### 集群

如果你的应用使用了 [Redis Cluster](https://redis.io/docs/latest/operate/oss_and_stack/management/scaling/)，请在 `src/config/redis.rs` 中列出一个或多个种子节点，客户端会自动发现其余拓扑结构：

```rust
redis.add_connection("sessions", ConnectionConfig::cluster([
    "redis://10.0.0.1:6379",
    "redis://10.0.0.2:6379",
]));
```

Redis Cluster 仅支持数据库 `0`。多键命令和事务要求所有涉及的键位于同一个哈希槽（hash slot）中，因此请使用诸如 `{user:42}:name` 和 `{user:42}:email` 的哈希标签将相关键分组。集群连接不支持[发布 / 订阅](#pubsub)或[阻塞命令](#blocking-commands)。

<a name="running-commands"></a>
## 执行命令

直接在 `laravel::redis` 上调用日常 Redis 命令即可在默认连接上运行它们。例如，下面的处理函数会递增文章的浏览计数器并返回更新后的数量：

```rust
use laravel::prelude::*;
use laravel::redis;

pub async fn view(Params(id): Params<i64>) -> laravel::Result<Json<isize>> {
    let views = redis::incr(format!("post:{id}:views"), 1).await?;

    Ok(Json(views))
}
```

每个辅助函数都会返回具体的 Rust 类型，例如 `get` 返回 `Option<String>`，`lrange` 返回 `Vec<String>`，`incr` 返回 `isize`，`exists` 返回 `bool`，`hgetall` 返回 `HashMap<String, String>`。查找不存在的键会返回 `None` 或空集合，而不会报错：

```rust
redis::set("name", "Taylor").await?;

let name = redis::get("name").await?;
let names = redis::lrange("names", 5, 10).await?;
```

顶层辅助函数涵盖字符串和键（`get`、`set`、`set_ex`、`set_nx`、`del`、`exists`、`expire`、`ttl`、`incr`、`decr`）、哈希（`hget`、`hset`、`hdel`、`hgetall`）、列表（`lpush`、`rpush`、`lpop`、`rpop`、`lrange`、`llen`）、集合（`sadd`、`srem`、`smembers`、`sismember`）以及有序集合（`zadd`、`zrem`、`zrange`、`zscore`）。要在默认连接上运行任何其他 Redis 命令，请导入 `Commands` 并在 `redis::default_connection()?` 上调用：

```rust
use laravel::redis::{self, Commands};

let mut redis = redis::default_connection()?;

let names = redis.mget(&["user:1:name", "user:2:name"]).await?;
let token = redis.get_del("invite:42").await?;
```

要让键自动过期，请向 `set_ex` 或 `expire` 传入持续时间（如 `5.minutes()`）：

```rust
redis::expire("name", 5.minutes()).await?;
```

由于 Redis 中的值以字符串形式存储，因此在存储结构化的 Rust 类型时需要自行序列化。例如，以下处理函数将用户偏好设置以 JSON 形式存储和读取：

```rust
use laravel::prelude::*;
use laravel::redis;
use serde::Serialize;

#[laravel::input]
#[derive(Serialize)]
pub struct Preferences {
    pub theme: String,
}

pub async fn update(
    Params(id): Params<i64>,
    Json(preferences): Json<Preferences>,
) -> laravel::Result<()> {
    let json = serde_json::to_string(&preferences)?;

    redis::set(format!("user:{id}:preferences"), json).await?;

    Ok(())
}

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<Option<Preferences>>> {
    let json = redis::get(format!("user:{id}:preferences")).await?;

    Ok(Json(json.map(|json| serde_json::from_str(&json)).transpose()?))
}
```

<a name="choosing-a-connection"></a>
### 选择连接

调用 `redis::default_connection()` 访问默认连接，或调用 `redis::connection(name)` 访问其他已配置的连接：

```rust
use laravel::redis::{self, Commands};

let mut reports = redis::connection("reports")?;

reports.hset("report:42", "status", "done").await?;
reports.expire("report:42", 3600).await?;
```

查找连接的开销很低，且返回的是指向共享连接的轻量级句柄，因此请在需要使用的地方直接获取连接，而不要将它们存储在结构体中。Laravel 会等到你执行第一条命令时才真正连接 Redis，因此直到实际运行命令时才会看到连接错误。

<a name="other-commands-and-return-types"></a>
### 其他命令与返回类型

要将响应解码为其他类型（例如原始字节），请通过 `client::AsyncCommands` 调用命令：

```rust
use laravel::redis::{self, client::AsyncCommands};

let mut redis = redis::default_connection()?;

let avatar: Option<Vec<u8>> = AsyncCommands::get(&mut redis, "avatar:42").await?;
```

对于没有提供类型化辅助方法的命令，可以使用 `command` 构建命令，通过 `arg` 附加参数，然后等待结果。请标注预期的返回类型，或使用 `let () =` 绑定响应以忽略返回值：

```rust
let info: String = redis.command("CLIENT").arg("INFO").await?;
```

<a name="pipelines-and-transactions"></a>
## 管道与事务

当需要一次性向 Redis 发送大量命令时，使用 `pipeline` 将它们打包成单次网络往返，而不是逐个 await 每条命令。Redis 会按顺序执行管道中的命令，但其他客户端的命令可能会穿插在其中。例如，下面这段管道代码会重置一千篇文章的浏览计数器（对每条命令调用 `ignore` 以丢弃其返回值）：

```rust
use laravel::redis;

let () = redis::default_connection()?
    .pipeline(|pipe| {
        for id in 1..=1000 {
            pipe.set(format!("post:{id}:views"), 0).ignore();
        }
    })
    .await?;
```

当命令必须以原子方式执行、不能被其他客户端的命令穿插时，请改用 `transaction`。它会在单个 `MULTI` / `EXEC` 块中发送所有命令，并以元组形式返回它们的结果：

```rust
let (user_visits, total_visits): (i64, i64) = redis::default_connection()?
    .transaction(|tx| {
        tx.incr("user_visits", 1).incr("total_visits", 1);
    })
    .await?;
```

由于 Redis 是在接收到整个事务块后才一并执行其中的每条命令，因此后面的命令无法检查同一事务中前面命令的返回结果。如果你需要根据中间值进行条件分支，请使用 Lua 脚本。

<a name="lua-scripts"></a>
### Lua 脚本

Lua 脚本在 Redis 服务器上以原子方式执行，同时允许你读取值并根据结果进行分支。将脚本传给 `eval`，使用 `key` 附加键名（在 Lua 中通过 `KEYS` 访问），并使用 `arg` 附加额外参数（在 Lua 中通过 `ARGV` 访问）。例如，以下脚本会递增第一个计数器，并在第一个计数器超过 5 时同时递增第二个计数器：

```rust
use laravel::redis;

let counter: i64 = redis::default_connection()?
    .eval(r#"
        local counter = redis.call("incr", KEYS[1])

        if counter > 5 then
            redis.call("incr", KEYS[2])
        end

        return counter
    "#)
    .key("first-counter")
    .key("second-counter")
    .await?;
```

要了解更多关于编写 Redis 脚本的内容，请查阅 [Redis Lua 脚本编写文档](https://redis.io/docs/latest/develop/programmability/eval-intro/)。

<a name="pubsub"></a>
## 发布 / 订阅（Pub / Sub）

Redis 发布 / 订阅允许一个进程向任意数量的监听进程广播消息。例如，处理函数可以在订单发货时发布事件，使所有订阅了 `orders` 频道的进程都能收到它。调用 `publish` 并传入任意实现了 `Serialize` 的值；字符串和数字会以纯文本形式发送，而结构体则会序列化为 JSON：

```rust
use laravel::redis;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct OrderShipped {
    pub id: i64,
}

redis::default_connection()?.publish("orders", OrderShipped { id: 42 }).await?;
redis::default_connection()?.publish("news", "We're open").await?;
```

调用 `subscribe` 会打开一个专用连接并返回一个传入消息的异步流。由于订阅者会一直监听直到停止，因此请在[控制台命令](console.md)中运行它：

```rust
use laravel::redis;
use laravel::stream::StreamExt;

let mut messages = redis::default_connection()?.subscribe("orders").await?;

while let Some(message) = messages.next().await {
    let order: OrderShipped = message.json()?;

    // Handle the shipped order...
}
```

每个 `Message` 提供以下方法：

| 方法 | 返回值 |
| --- | --- |
| `channel()` | 消息发布所在的频道 |
| `pattern()` | 对于模式订阅，返回匹配的模式；否则返回 `None` |
| `body()` | 发布时的原始消息字节 |
| `text()` | UTF-8 文本格式的消息载荷 |
| `json::<T>()` | 从 JSON 反序列化后的消息载荷 |

你可以传入切片（例如 `&["orders", "refunds"]`）一次订阅多个频道，或调用 `psubscribe("users.*")` 订阅所有匹配 glob 模式的频道。丢弃该流时会自动取消订阅。

如果订阅连接断开，它会尝试重连最多 30 秒，然后结束流并退出 `while let` 循环。由于 Redis 不会在订阅者断开期间缓存消息，重连期间发布的消息将会丢失。如果需要保证消息送达，请改用[队列](queues.md)。

<a name="blocking-commands"></a>
## 阻塞命令

默认情况下，每个请求都会共享每个命名 Redis 连接对应的单一多路复用连接。在该共享连接上运行诸如 `BLPOP` 之类的阻塞命令会导致等待该连接的其他请求被阻塞，而 `WATCH` 也会干扰其他请求的事务。因此，请在专用连接上运行阻塞命令。

例如，下面这个工作进程会在 `uploads` 列表上最多等待 5 秒以获取一个条目，返回列表名和条目，或在超时时返回 `None`：

```rust
use laravel::redis::{self, Commands};

let mut worker = redis::default_connection()?.dedicated().await?;

let upload: Option<[String; 2]> = worker.blpop("uploads", 5.0).await?;
```

`dedicated` 会打开一个连接到同一服务器和数据库的独立连接，没有响应超时限制，并在被丢弃时关闭。专用连接不会自动重连，因此如果发生错误请重新打开一个连接。

<a name="lost-connections"></a>
## 连接断开

当 Redis 重启或发生故障转移时，Laravel 会在下一条命令时自动打开一个新连接。如果在连接断开时有诸如 `GET` 之类的读命令正在执行，系统会重试一次；而写命令则会返回错误，因为服务器可能已经执行了该命令。

某些 Redis 服务器和代理会关闭空闲连接。如果服务器超过五秒未响应，Laravel 会在发送下一条命令前先发送一条 `PING`。如果连接已断开，Laravel 会在发送命令前建立新连接。

<a name="adding-connections-at-runtime"></a>
## 在运行时添加连接

当某个 Redis 连接的 URL 在启动前尚未知晓时（例如从数据库加载的连接），你可以在 `src/app.rs` 的 `booted` 钩子中添加或替换连接：

```rust
use laravel::config::redis::ConnectionConfig;
use laravel::redis::RedisManager;

Application::configure().booted(async |app| {
    app.resolve::<RedisManager>().await?.add_connection(
        "reports",
        ConnectionConfig::new("redis://reports.internal:6379"),
    );

    Ok(())
});
```

你也可以直接从处理函数或控制台命令中调用 `redis::manager().add_connection(..)` 和 `redis::manager().remove_connection(..)`。任何正在使用被替换或被移除连接的请求都会正常完成，旧连接会在它们结束后关闭。由于已注册的连接会一直保留在内存中直到被移除，因此在停用动态连接（例如多租户服务器）时请务必调用 `remove_connection`。
