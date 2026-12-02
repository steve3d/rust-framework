# 数据库：快速入门

- [简介](#introduction)
- [配置](#configuration)
    - [数据库驱动](#drivers)
    - [SQLite](#sqlite)
    - [配置更多连接](#defining-more-connections)
    - [时间精度](#time-precision)
    - [驱动选项](#typed-options-and-session-policy)
- [运行原生查询](#raw-queries)
    - [执行 Select 查询](#running-a-select-query)
    - [执行 Insert、Update 与 Delete 语句](#running-insert-update-and-delete-statements)
    - [绑定参数值](#captured-bindings)
    - [将行映射为结构体](#mapping-rows-to-structs)
    - [返回插入的 ID 与行数据](#typed-and-bulk-returning-writes)
    - [JSON 列](#json-collections-and-identifiers)
    - [枚举、UUID 与 IP 地址](#enums-and-ip-addresses)
    - [日期与时间戳](#dates-and-timestamps)
    - [精确小数（Decimal）](#decimals)
    - [流式读取结果](#scalars-streaming-and-multiple-results)
    - [错误处理](#metadata-errors-and-escaping)
- [数据库事务](#transactions)
    - [处理死锁](#retrying-concurrency-failures)
    - [事务提交后的工作](#after-commit-work-from-business-logic)
    - [手动管理事务](#managing-a-transaction-yourself)
- [使用多个数据库连接](#driver-neutral-connections)
    - [作用域默认连接](#scoped-default-connections)
    - [运行时动态添加连接](#laziness-and-dynamic-connections)
- [读写分离连接](#read-and-write-connections)
    - [跨请求防止读取过期数据](#preventing-stale-database-reads)
- [监听查询事件](#query-diagnostics)
- [原生 SQLx 访问](#native-sqlx-access)
- [测试](#testing)

<a name="introduction"></a>
## 简介

几乎每个现代 Web 应用都需要与数据库交互。Laravel 基于 [SQLx](https://github.com/launchbadge/sqlx) 构建，为 PostgreSQL、MySQL、MariaDB 和 SQLite 提供了一流的支持——无论你是通过 `db::query!` 编写原生 SQL、使用流畅的[查询构造器](queries.md)，还是使用[模型](models.md)。

应用中的大多数查询都会通过模型和查询构造器完成。本指南将介绍如何配置数据库连接、使用事务和只读副本，以及在原生 SQL 更清晰时如何直接编写 SQL。若要创建和修改数据表，请参阅[数据库迁移](migrations.md)。

<a name="configuration"></a>
## 配置

数据库配置位于 `src/config/database.rs`。新应用默认定义一个名为 `postgres` 的连接。通过 `DB_CONNECTION` 配置默认连接名称，通过 `DATABASE_URL` 配置连接字符串：

```ini
DB_CONNECTION=postgres
DATABASE_URL=postgres://postgres@127.0.0.1/laravel
```

Laravel 会根据 URL 协议头选择驱动：`postgres://`、`mysql://`、`mariadb://` 或 `sqlite:`。尽管 MySQL 和 MariaDB 共用通信协议，但部分 SQL 语法存在差异，因此连接 MariaDB 服务器时请务必使用 `mariadb://`，以便查询构造器生成兼容 MariaDB 的 SQL。

<a name="drivers"></a>
### 数据库驱动

每个数据库驱动都通过 `laravel-rust` 的 Cargo feature 启用，使你的应用只编译实际用到的驱动。新应用在 `Cargo.toml` 中默认启用了 `database-postgres`。如需切换驱动或添加其他数据库引擎，请更新 `Cargo.toml` 中的 feature 列表：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["database-postgres", "database-sqlite"] }
```

| Feature | 支持的数据库 |
| --- | --- |
| `database-postgres` | PostgreSQL |
| `database-mysql` | MySQL 与 MariaDB |
| `database-sqlite` | SQLite |

如果未启用任何数据库驱动 feature，`laravel::db` 模块将不存在，基于数据库的 Session、缓存和队列驱动也无法运行。

<a name="sqlite"></a>
### SQLite

SQLite 将整个数据库保存在单个文件中，无需运行独立的数据库服务器，非常适合本地开发和小型应用。若要使用 SQLite 替代 PostgreSQL，请在 `Cargo.toml` 中将 `database-postgres` 替换为 `database-sqlite`，然后配置 `.env` 文件：

```ini
DB_CONNECTION=sqlite
DATABASE_URL=sqlite://storage/app/database.sqlite?mode=rwc
```

路径相对于应用根目录解析。只要父目录已存在，`mode=rwc` 会在首次使用时自动创建数据库文件。

你也可以在 URL 中设置 SQLite 的 [`journal_mode`](https://www.sqlite.org/pragma.html#pragma_journal_mode)、[`synchronous`](https://www.sqlite.org/pragma.html#pragma_synchronous) 和 `busy_timeout`（毫秒），未指定的选项将保持默认值。例如，`wal` 日志模式允许在另一个连接写入的同时继续执行读取：

```ini
DATABASE_URL=sqlite://storage/app/database.sqlite?mode=rwc&journal_mode=wal&synchronous=normal
```

<a name="defining-more-connections"></a>
### 配置更多连接

当应用需要连接多个数据库（例如独立的报表数据库）时，可以在 `src/config/database.rs` 中注册额外的命名连接。请从 `Database::from_env(env)` 开始构建，确保默认连接继续从环境变量读取 `DB_CONNECTION`、`DATABASE_URL`、`DB_MAX_CONNECTIONS`、`DB_TIME_PRECISION` 以及[读写分离](#read-and-write-connections)相关变量：

```rust
use laravel::config::database::{ConnectionConfig, Database};
use laravel::config::{self, Env};

#[config::section]
fn database(env: &Env) -> Database {
    let mut database = Database::from_env(env);

    database.add_connection(
        "reporting",
        ConnectionConfig::new(env.get("REPORTING_DATABASE_URL").unwrap_or_default())
            .max_connections(20),
    );

    database
}
```

默认情况下，每个连接最多维护 10 个打开连接的连接池。在高并发场景下，你可以通过 `DB_MAX_CONNECTIONS` 提高默认连接的连接池大小，同时确保所有应用实例的连接数总和不超过数据库服务器的连接上限：

```ini
DB_MAX_CONNECTIONS=20
```

对于额外添加的连接，可以在 `ConnectionConfig` 上链式调用 `max_connections`，如上面的 `reporting` 所示。查询从连接池获取连接的默认等待上限为 30 秒，超时将返回错误。若要调整连接池超时，可在 `ConnectionConfig` 上调用 `acquire_timeout`、`idle_timeout` 或 `max_lifetime`（例如 `.acquire_timeout(5.seconds())`）。

Laravel 会在首次执行查询时才延迟打开连接池，因此除非你自己的启动钩子执行了数据库查询，否则数据库暂时不可达不会阻止应用启动。

关于如何在命名连接上执行查询，请参阅[使用多个数据库连接](#driver-neutral-connections)。

<a name="time-precision"></a>
### 时间精度

默认情况下，每个数据库连接都以微秒精度（小数点后 6 位）存储时间戳、日期时间和时间，与 PostgreSQL 和 MySQL 支持的最高精度一致。在将时间值发送到数据库之前，Laravel 会按连接的精度进行截断（而不是交给数据库四舍五入），且[表结构构造器](schema.md#column-types)的时间列默认也使用相同精度。这样一来，在 `laravel::now()` 时刻写入的行绝不会被四舍五入到未来时间，确保查询截止至 `laravel::now()` 的记录时总能查到它。

如果希望只存储整秒，或设置 `0` 到 `6` 之间的其他精度，请在 `.env` 文件中设置 `DB_TIME_PRECISION`：

```ini
DB_TIME_PRECISION=0
```

对于额外连接，请在 `src/config/database.rs` 中对 `ConnectionConfig` 链式调用 `time_precision`：

```rust
database.add_connection(
    "legacy",
    ConnectionConfig::new("mysql://app@10.0.0.5/legacy").time_precision(0),
);
```

在迁移中使用 `.precision(n)` 自定义列精度时，请确保该值不小于所属连接的精度。如果列的精度低于连接精度，数据库会对传入值进行四舍五入而非截断；而精度高于连接精度的列依然只会收到按连接精度截断后的值。

> [!NOTE]
> 如果在已经运行过迁移的应用中修改了 `DB_TIME_PRECISION`，请编写新的迁移文件，使用 `.precision(n).change()` 更新现有的时间列。

<a name="typed-options-and-session-policy"></a>
### 驱动选项

对于 TLS、Unix 套接字或其他无法通过 URL 表达的设置，可以在 `src/config/database.rs` 中直接使用对应驱动的 SQLx 选项构建连接。`initialize` 会在连接池每次打开新连接时执行指定的 SQL：

```rust
use laravel::config::database::{ConnectionConfig, Database};
use laravel::config::{self, Env};
use laravel::db::sqlx::postgres::{PgConnectOptions, PgSslMode};

#[config::section]
fn database(env: &Env) -> Database {
    let mut database = Database::from_env(env);

    let postgres = ConnectionConfig::postgres(
        PgConnectOptions::new()
            .host("db.internal")
            .username("app")
            .database("app")
            .ssl_mode(PgSslMode::Require),
    )
    .initialize("SET search_path TO app, public");

    database.add_connection("postgres", postgres);

    database
}
```

`ConnectionConfig::mysql`、`ConnectionConfig::mariadb` 和 `ConnectionConfig::sqlite` 也接受相同的构建器选项。使用驱动选项替换默认连接时，如果需要自定义连接池大小或时间精度，请直接在 `ConnectionConfig` 上链式调用 `max_connections` 或 `time_precision`。

<a name="raw-queries"></a>
## 运行原生查询

配置好连接后，就可以使用 `db::query!` 宏运行原生 SQL 查询。照常编写 SQL，并用花括号包裹任意 Rust 变量。该宏会自动将每个变量绑定为查询参数，从而彻底杜绝 SQL 注入。下面这个处理器根据 URL 中的 ID 查找用户，找不到时返回 `404`：

```rust
use laravel::db;
use laravel::prelude::*;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<String> {
    let user = db::query!("SELECT id, name FROM users WHERE id = {id}")
        .select_one()
        .await?
        .or_abort(404)?;

    let name: String = user.try_get("name")?;

    Ok(name)
}
```

该宏默认在默认连接上运行查询。它在编译期不会对照数据库表结构校验 SQL，因此列名拼写错误会在运行时报错，而不是编译报错。

<a name="running-a-select-query"></a>
### 执行 Select 查询

`select` 返回所有匹配的行，`select_one` 返回第一行（如果存在）。使用 `try_get` 按列名或从 0 开始的列位置读取字段：

```rust
use laravel::db;

let active = true;

let users = db::query!("SELECT id, name FROM users WHERE active = {active}")
    .select()
    .await?;

for user in users {
    let name: String = user.try_get("name")?;
}
```

大多数情况下，你更希望直接将行映射为结构体，详见[将行映射为结构体](#mapping-rows-to-structs)。当查询只返回单个值（如计数）时，`scalar` 会直接返回该值；若没有行则返回 `None`：

```rust
let count = db::query!("SELECT COUNT(*) FROM users").scalar::<i64>().await?.unwrap_or(0);
```

调用返回多个结果集的存储过程时，请使用 `select_result_sets` 按顺序收集每个结果集，并读取其 `rows`：

```rust
let account_id = 42;

let sets = db::query!("CALL account_summary({account_id})")
    .select_result_sets()
    .await?;

for row in &sets[0].rows {
    let balance: i64 = row.try_get("balance")?;
}

for row in &sets[1].rows {
    let invoice_id: i64 = row.try_get("id")?;
}
```

<a name="running-insert-update-and-delete-statements"></a>
### 执行 Insert、Update 与 Delete 语句

使用 `insert`、`update` 和 `delete` 方法对数据库执行写入语句。`update` 和 `delete` 均返回受查询影响的行数：

```rust
use laravel::db;

let (name, email) = ("Taylor", "taylor@example.com");

db::query!("INSERT INTO users (name, email) VALUES ({name}, {email})")
    .insert()
    .await?;

let updated = db::query!("UPDATE users SET votes = 100 WHERE name = {name}")
    .update()
    .await?;

let deleted = db::query!("DELETE FROM users WHERE votes < 10").delete().await?;
```

若要取回新插入行的 ID，请参阅[返回插入的 ID 与行数据](#typed-and-bulk-returning-writes)。对于不返回结果的语句（如 `DROP TABLE`），请使用 `statement`：

```rust
db::query!("DROP TABLE users").statement().await?;
```

若要执行以分号分隔的多条语句，请使用 `unprepared`。由于它会直接发送原始 SQL 而不做预处理，因此无法绑定参数；如果查询中包含任何捕获变量将会返回错误：

```rust
db::query!(
    "CREATE TABLE audit_logs (id INTEGER PRIMARY KEY, message TEXT);
     CREATE INDEX audit_logs_message_index ON audit_logs (message);"
)
.unprepared()
.await?;
```

<a name="captured-bindings"></a>
### 绑定参数值

花括号捕获支持变量名或字段访问，例如 `{email}`、`{user.id}` 或 `{form.address.city}`。宏会借用每个捕获值，因此之后你仍可继续使用这些变量。由于它仅支持名称和字段，方法调用等其他表达式请先计算并存入局部变量。

若要匹配列表，可以使用 `{...name}` 展开 `Vec`、数组或切片，它会为每个元素绑定一个参数：

```rust
use laravel::db;

let roles = vec!["admin", "editor"];

let users = db::query!("SELECT * FROM users WHERE role IN ({...roles})")
    .select()
    .await?;
```

传入空列表会直接报错而不执行查询，因此当列表来自用户输入时请先判空。请将捕获放在 SQL 引号和注释之外；如需在 SQL 中写入字面量花括号，请写为 `{{` 或 `}}`。

<a name="bulk-row-expansion"></a>
#### 批量插入多行

若要在一条语句中插入集合中的多行数据，可以使用 `{...users(name, email)}` 展开语法。它会为每个元素生成一组带括号的值，并绑定你列出的字段：

```rust
use laravel::db;

struct NewUser {
    name: String,
    email: String,
}

let users = vec![
    NewUser { name: "Taylor".into(), email: "taylor@example.com".into() },
    NewUser { name: "Jess".into(), email: "jess@example.com".into() },
];

let inserted = db::query!("INSERT INTO users (name, email) VALUES {...users(name, email)}")
    .insert()
    .await?;

let count = inserted.rows_affected();
```

请将展开表达式直接放在 `VALUES` 之后，不要在外面再加括号。每个字段都会占用一个绑定参数——PostgreSQL 和 MySQL 单条查询最多支持 65,535 个参数，SQLite 最多支持 32,766 个参数。数据量更大时请分批插入。

<a name="mapping-rows-to-structs"></a>
### 将行映射为结构体

若要将查询结果映射为自定义结构体，请派生 `db::FromRow` 并调用 `select_as` 或 `select_one_as`。字段默认按名称与列对应，使用 `#[db(rename = "...")]` 可将字段映射到不同名称的列：

```rust
use laravel::db;

#[derive(Debug, db::FromRow)]
struct Subscriber {
    id: i64,
    #[db(rename = "email_address")]
    email: String,
    nickname: Option<String>,
}

let id = 42;

let subscriber: Option<Subscriber> =
    db::query!("SELECT id, email_address, nickname FROM subscribers WHERE id = {id}")
        .select_one_as()
        .await?;

let subscribers = db::query!("SELECT id, email_address, nickname FROM subscribers")
    .select_as::<Subscriber>()
    .await?;
```

映射会自动忽略多余的列；如果缺少所需列，或非 `Option` 字段遇到了 `NULL`，则会返回错误。如果每行只读取单个列，可以直接映射为该列的类型：

```rust
let ids = db::query!("SELECT id FROM users WHERE active").select_as::<i64>().await?;
```

`#[db(json)]` 可将 JSON 列解码为任何实现了 `Deserialize` 的字段。在 `Option` 字段上，SQL `NULL` 和 JSON `null` 都会被读取为 `None`：

```rust
#[derive(db::FromRow)]
struct User {
    id: i64,
    #[db(json)]
    roles: Vec<String>,
    #[db(json)]
    preferences: Option<serde_json::Value>,
}
```

若要将列映射为单字段包装结构体，请派生 `Newtype`（已包含在 [prelude](prelude.md) 中）。该结构体随后会按其内部值的类型进行绑定和解码，因此既可用于 `FromRow` 字段，也可作为[模型](models.md)列：

```rust
use laravel::db;
use laravel::prelude::*;

#[derive(Debug, Newtype)]
struct Email(String);

#[derive(Debug, db::FromRow)]
struct Subscriber {
    id: i64,
    email: Email,
}
```

对于自定义转换（例如将文本列中的 IANA 时区名称解析为 `TimeZone`），请实现 `db::Decode`。`index` 是该列在行中从 0 开始的位置索引，你可以将其传给 `row.try_get` 来读取底层数据库值：

```rust
use laravel::db::{AnyRow, Decode};
use laravel::time::tz::TimeZone;

struct UserTimeZone(TimeZone);

impl Decode for UserTimeZone {
    fn decode(row: &AnyRow, index: usize) -> laravel::Result<Self> {
        let name: String = row.try_get(index)?;

        Ok(Self(TimeZone::get(&name)?))
    }
}
```

<a name="typed-and-bulk-returning-writes"></a>
### 返回插入的 ID 与行数据

若要获取新插入行的 ID，请调用 `insert_returning_id`。在 PostgreSQL 和 SQLite 上需包含 `RETURNING id` 子句；在 MySQL 和 MariaDB 上请省略该子句，Laravel 会自动读取自增 ID：

```rust
use laravel::db;

let name = "Taylor";

let id: Option<i64> = db::query!("INSERT INTO users (name) VALUES ({name}) RETURNING id")
    .insert_returning_id()
    .await?;
```

若要从写入操作中取回整行数据，请编写 `RETURNING` 子句并使用以下 returning 方法。带 `_as` 后缀的方法会通过 `db::FromRow` 映射行数据：

```rust
#[derive(db::FromRow)]
struct User {
    id: i64,
    name: String,
}

let (id, name) = (42, "Taylor Otwell");

let user = db::query!("UPDATE users SET name = {name} WHERE id = {id} RETURNING id, name")
    .update_returning_as::<User>()
    .await?;
```

| 语句 | 首行（`Option<T>`） | 所有行（`Vec<T>`） |
| --- | --- | --- |
| `INSERT` | `insert_returning_as` | `insert_returning_all_as` |
| `UPDATE` | `update_returning_as` | `update_returning_all_as` |
| `DELETE` | `delete_returning_as` | `delete_returning_all_as` |

每个方法还有不带 `_as` 后缀的原始变体（如 `insert_returning` 或 `update_returning_all`），返回 `AnyRow`，可通过 `try_get` 读取：

```rust
if let Some(row) = db::query!(
    "UPDATE users SET name = {name} WHERE id = {id} RETURNING id, name"
)
.update_returning()
.await?
{
    let updated_name: String = row.try_get("name")?;
}
```

PostgreSQL 和 SQLite 在 `INSERT`、`UPDATE` 和 `DELETE` 上均支持 `RETURNING`；MariaDB 在 `INSERT` 和 `DELETE` 上支持；MySQL 不支持 `RETURNING`。

<a name="json-collections-and-identifiers"></a>
### JSON 列

若要将自定义 Rust 类型存储为 JSON，请在派生 Serde trait 的同时派生 `db::Json`。在查询中可以像普通参数一样绑定它，并通过 `try_get` 或 `FromRow` 字段读回：

```rust
use laravel::db;
use laravel::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, db::Json)]
struct Preferences {
    theme: String,
    notifications: bool,
}

let id = 42;
let preferences = Preferences { theme: "dark".into(), notifications: true };

db::query!("UPDATE users SET preferences = {preferences} WHERE id = {id}")
    .update()
    .await?;

let row = db::query!("SELECT preferences FROM users WHERE id = {id}")
    .select_one()
    .await?
    .or_abort(404)?;

let preferences: Preferences = row.try_get("preferences")?;
```

将 `Vec` 或其他集合捕获为 `{roles}` 时会绑定为单个 JSON 值，而 `{...roles}` 则会展开为每个元素一个参数。PostgreSQL 和 MySQL 使用原生 JSON 列存储，SQLite 则以文本存储。

<a name="enums-and-ip-addresses"></a>
### 枚举、UUID 与 IP 地址

若要将无字段的枚举作为文本存储，请派生 `Enum`（已包含在 [prelude](prelude.md) 中）。它遵循 Serde 的命名规则，因此 `#[serde(rename_all)]` 和 `#[serde(rename)]` 决定了存储的文本值：

```rust
use laravel::db;
use laravel::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
enum Status {
    PendingReview,
    Active,
}

let id = 42;
let status = Status::PendingReview;

db::query!("UPDATE posts SET status = {status} WHERE id = {id}")
    .update()
    .await?;
```

上述代码会存入 `pending_review`。如果读取到的字符串不匹配任何变体，则会返回错误。对于变体携带数据的枚举，请改用 `#[derive(db::Json)]` 并存储在 JSON 列中（如 `table.json("payment_method")` 或 `table.jsonb("payment_method")`）：

```rust
use laravel::db;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, db::Json)]
enum PaymentMethod {
    Card { last4: String },
    BankTransfer,
}

let id = 42;
let method = PaymentMethod::Card { last4: "4242".into() };

db::query!("UPDATE orders SET payment_method = {method} WHERE id = {id}")
    .update()
    .await?;
```

对于 UUID 和 ULID，请使用 `laravel::str::Uuid` 和 `laravel::str::Ulid`。`Uuid` 在 PostgreSQL 上绑定为原生 UUID，在其他数据库上绑定为文本；`Ulid` 始终绑定为文本。`IpAddr` 同样绑定为文本，因此请存储在文本列中（与表结构构造器的 `ip_address` 列一致）：

```rust
use std::net::IpAddr;

use laravel::db;
use laravel::str::{self, Ulid, Uuid};

let id: Uuid = str::uuid();
let trace_id: Ulid = str::ulid();
let ip_address: IpAddr = "203.0.113.7".parse()?;

db::query!(
    "INSERT INTO logins (id, trace_id, ip_address) VALUES ({id}, {trace_id}, {ip_address})"
)
.insert()
.await?;
```

<a name="dates-and-timestamps"></a>
### 日期与时间戳

日期和时间使用 [`laravel::time`](time.md) 中的类型：

```rust
use laravel::db;
use laravel::prelude::*;
use laravel::time::Timestamp;
use laravel::time::civil::Date;

let id = 42;
let ships_on: Date = "2026-11-20".parse()?;
let paid_at = laravel::now().timestamp();

db::query!("UPDATE orders SET ships_on = {ships_on}, paid_at = {paid_at} WHERE id = {id}")
    .update()
    .await?;

let order = db::query!("SELECT ships_on, paid_at FROM orders WHERE id = {id}")
    .select_one()
    .await?
    .or_abort(404)?;

let paid_at: Option<Timestamp> = order.try_get("paid_at")?;
```

| Rust 类型 | 含义 | PostgreSQL | MySQL | SQLite |
| --- | --- | --- | --- | --- |
| `time::civil::Date` | 日历日期 | `DATE` | `DATE` | Text |
| `time::civil::Time` | 一天中的时间 | `TIME` | `TIME` | Text |
| `time::civil::DateTime` | 不含时区的日期时间 | `TIMESTAMP` | `DATETIME` | Text |
| `time::Timestamp` | 瞬时时间戳 | `TIMESTAMPTZ` 或 `TIMESTAMP` | `TIMESTAMP` 或 `DATETIME` | Text |

Laravel 统一以 UTC 存储时间，因此在所有数据库上，`Timestamp` 字段都能直接读取表结构构造器 `timestamps()` 创建的列（即使其中部分列本身不含时区）。

<a name="decimals"></a>
### 精确小数（Decimal）

对于价格、账户余额等需要精确表示的小数，请使用 `laravel::numeric::Decimal` 而非浮点数：

```rust
use laravel::db;
use laravel::numeric::Decimal;
use laravel::prelude::*;

let id = 42;
let subtotal: Decimal = "149.99".parse()?;
let tax: Decimal = "12.37".parse()?;
let total = (&subtotal + &tax).round(2);

db::query!("UPDATE orders SET total = {total} WHERE id = {id}")
    .update()
    .await?;

let order = db::query!("SELECT total FROM orders WHERE id = {id}")
    .select_one()
    .await?
    .or_abort(404)?;

let total: Decimal = order.try_get("total")?;
```

`Decimal` 支持标准算术运算（`+`、`-`、`*`、`/`）、比较运算以及 `.round(2)`、`.with_scale(2)` 等舍入方法。如果后续还要复用操作数，请像 `&subtotal + &tax` 那样以引用方式进行运算。

`Decimal` 在 PostgreSQL 上映射为 `NUMERIC`，在 MySQL 上映射为 `DECIMAL`，在 SQLite 上映射为 `NUMERIC` 或文本。请从字符串解析 `Decimal` 而不是从浮点数转换，以完整保留每一位数字。由于 SQLite 没有原生的精确小数类型，会将带小数的 `NUMERIC` 值存为浮点数（约 15 位精度），因此在 SQLite 上存储高精度小数时请使用文本列。

<a name="scalars-streaming-and-multiple-results"></a>
### 流式读取结果

`select` 会一次性将所有匹配行加载到内存中，在处理整张订阅者表等大表时可能会耗尽内存。若要逐行处理，请传入异步闭包调用 `each`；一旦遇到首个错误，迭代会立即停止：

```rust
use laravel::db;

db::query!("SELECT email FROM subscribers").each(async |row| {
    let email: String = row.try_get("email")?;

    // 发送简报邮件...

    Ok(())
}).await?;
```

`each` 在完成前会一直占用连接池中的一个连接，因此请勿在闭包内执行耗时操作。此外，该闭包不能修改外部变量。如果需要收集行、维护累加值或提前中止遍历，请使用 `cursor`，它会返回一个行流（Stream）：

```rust
use laravel::db;
use laravel::stream::TryStreamExt;

let mut cursor = db::query!("SELECT id, email FROM subscribers ORDER BY id").cursor();
let mut sent = 0;

while let Some(row) = cursor.try_next().await? {
    let email: String = row.try_get("email")?;

    // 发送简报邮件...

    sent += 1;
}
```

若要将流中的每一行直接映射为派生了 `db::FromRow` 的结构体，请使用 `cursor_as`：

```rust
use laravel::db;
use laravel::stream::TryStreamExt;

#[derive(db::FromRow)]
struct Subscriber {
    id: i64,
    email: String,
}

let mut cursor = db::query!("SELECT id, email FROM subscribers ORDER BY id")
    .cursor_as::<Subscriber>();

while let Some(subscriber) = cursor.try_next().await? {
    tracing::info!(id = subscriber.id, email = %subscriber.email, "Processing subscriber");
}
```

<a name="metadata-errors-and-escaping"></a>
### 错误处理

查询失败会返回标准的 `laravel::Error`，在处理器中用 `?` 传播即可返回 `500` 响应。每条错误消息都会包含数据库错误、连接名、驱动名称和 SQL 语句，例如 `no such table: subscribers (Connection: primary, Driver: SQLite, SQL: INSERT INTO subscribers (email) VALUES (?))`。绑定值会被省略，且错误会记录构建该查询的源码调用位置。若要处理特定约束失败（例如重复邮箱），可以使用 `db::is_unique_violation` 检查错误：

```rust
use laravel::db;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct Subscribe {
    #[validate(required, email)]
    email: String,
}

pub async fn subscribe(
    Valid(Subscribe { email }): Valid<Subscribe>,
) -> laravel::Result<Redirect> {
    match db::query!("INSERT INTO subscribers (email) VALUES ({email})").insert().await {
        Ok(_) => {}
        Err(error) if db::is_unique_violation(&error) => {
            // 已经订阅过了...
        }
        Err(error) => return Err(error),
    }

    Ok(Redirect::back())
}
```

Laravel 提供了跨 PostgreSQL、MySQL、MariaDB 和 SQLite 的常见数据库错误分类辅助函数：

| 辅助函数 | 匹配错误 |
| --- | --- |
| `db::is_unique_violation(&error)` | 唯一约束或主键冲突 |
| `db::is_foreign_key_violation(&error)` | 外键约束冲突 |
| `db::is_check_violation(&error)` | `CHECK` 约束冲突 |
| `db::is_lost_connection(&error)` | 连接断开、服务器重启或主库故障切换为只读 |

<a name="transactions"></a>
## 数据库事务

在两个账户之间转账时，两次更新必须同时成功或同时失败。使用 `db::transaction` 在默认连接的数据库事务中运行异步闭包：当闭包返回 `Ok` 时，Laravel 自动提交事务；返回错误时自动回滚：

```rust
use laravel::db;

let (from, to, amount) = (1_i64, 2_i64, 25_i64);

db::transaction(async |tx| {
    db::query!(tx, "UPDATE accounts SET balance = balance - {amount} WHERE id = {from}")
        .update()
        .await?;

    db::query!(tx, "UPDATE accounts SET balance = balance + {amount} WHERE id = {to}")
        .update()
        .await?;

    Ok(())
})
.await?;
```

闭包可以借用外部变量并返回一个值，提交成功后 `db::transaction` 会将该值返回：

```rust
let order_id: i64 = db::transaction(async |tx| {
    let order_id = db::query!(
        tx,
        "INSERT INTO orders (user_id, total) VALUES ({user_id}, {total}) RETURNING id"
    )
        .insert_returning_id()
        .await?
        .expect("inserted order ID");

    db::query!(tx, "INSERT INTO order_items (order_id, sku) VALUES ({order_id}, {sku})")
        .insert()
        .await?;

    Ok(order_id)
})
.await?;
```

若要在其他连接上开启事务，请在该连接上调用 `transaction`：`db::connection("reporting")?.transaction(async |tx| { .. })`。

在闭包内部，所有针对该事务所属连接的查询都会自动加入当前事务——即使是不经过 `tx` 的查询也是如此。普通辅助函数可以直接运行 `db::query!` 或模型查询并读取到未提交的行，其写入操作也会随外层事务一同回滚。数据库 Session、缓存和队列存储、`unique` 和 `exists` [验证规则](validation.md#database-records)以及被 await 的监听器都会自动参与当前活跃事务。

在事务闭包内再次调用 `db::transaction` 会创建一个保存点（Savepoint）。内层闭包失败时，仅回滚内层的写入，外层事务继续执行。因此一个函数可以放心地用 `db::transaction` 包裹自己的写入操作，无论它是否在另一个事务中被调用，行为都完全一致。

有几类操作在事务中表现有所不同：

- 在通过 `task::spawn` 启动的子任务中执行查询会失败，因为子任务可能比事务存活更久。请改为在事务内 await 完成工作，或在提交后再启动子任务。
- 若要写入必须不受回滚影响的数据（如审计日志），请在 `db::default_connection()?.outside_transaction()` 上执行。
- 在 MySQL 和 SQLite 上，`each` 闭包内部不能再执行查询，因为游标正占用着事务连接；请先用 `select` 读出所有行。
- MySQL 在执行修改表结构的语句（如 `CREATE TABLE`）时会隐式提交当前事务，因此请勿在事务中执行表结构变更。

<a name="retrying-concurrency-failures"></a>
### 处理死锁

在高并发下，两个事务可能会发生死锁并导致数据库中止其中之一。`transaction_with_attempts` 会在发生死锁或 MySQL/SQLite 锁等待超时时自动重试闭包，最多尝试指定次数：

```rust
use laravel::db;

let id = 42_i64;

db::transaction_with_attempts(3, async |tx| {
    db::query!(tx, "UPDATE accounts SET balance = balance + 1 WHERE id = {id}")
        .update()
        .await?;

    Ok(())
})
.await?;
```

每次尝试都会运行闭包的一份新克隆，因此闭包必须实现 `Clone`。它可以借用外部变量，但不能修改它们。其他错误（如约束冲突）不会触发重试。请勿将不能重复执行的副作用（如发送邮件）放在事务闭包中，而应注册为[事务提交后的工作](#after-commit-work-from-business-logic)。

<a name="after-commit-work-from-business-logic"></a>
### 事务提交后的工作

有些操作必须在相关数据确实提交之后才能执行，例如发送订单确认。`db::after_commit` 允许你在事务内的任意位置注册这类回调，而无需层层传递事务对象。下面这个函数记录订单，并在订单提交后才输出日志：

```rust
use laravel::db;

pub async fn place_order(user_id: i64, total: i64) -> laravel::Result<()> {
    db::query!("INSERT INTO orders (user_id, total) VALUES ({user_id}, {total})")
        .insert()
        .await?;

    db::after_commit(async move || {
        tracing::info!(user_id, "Order placed");

        Ok(())
    })
    .await
}

db::transaction(async |_| place_order(1, 4_999).await).await?;
```

当没有活跃事务时，回调会立即执行；如果事务回滚，Laravel 会丢弃该回调；在嵌套保存点中，回调会等到最外层事务提交后才执行。

回调在连接释放后运行，因此可以安全地查询已提交的数据。由于闭包必须拥有所捕获值的所有权，上例使用了 `async move`。如果回调失败，`db::transaction` 会返回 `AfterCommitError`，而已提交的数据仍保留在数据库中。

提交后回调保存在内存中，因此如果进程在执行前退出则会丢失。对于需要持久化保证的后续任务，请改为[分发队列任务](queues.md)。在事务内分发的队列任务以及[事件](events.md#database-transactions)（标注了 `at_dispatch` 的监听器除外）都会自动等待事务提交后再执行。

<a name="managing-a-transaction-yourself"></a>
### 手动管理事务

`db::transaction` 会自动处理提交与回滚，适合绝大多数场景。如果你需要自行决定何时提交或回滚，可以调用 `db::begin`，或在指定连接上调用 `begin`。在事务对象上调用 `begin` 则会创建一个保存点：

```rust
use laravel::db;

let mut transaction = db::begin().await?;

db::query!(transaction, "INSERT INTO notes (body) VALUES ('Keep this note')")
    .insert()
    .await?;

let mut savepoint = transaction.begin().await?;

db::query!(savepoint, "INSERT INTO notes (body) VALUES ('Discard this note')")
    .insert()
    .await?;

savepoint.rollback().await?;

transaction.commit().await?;
```

丢弃（Drop）尚未提交的事务会自动将其回滚。不经过事务对象的普通查询和 `db::after_commit` 只有在 `transaction.scope(async |tx| { .. })` 作用域内才会加入该手动事务。

<a name="driver-neutral-connections"></a>
## 使用多个数据库连接

`db::query!` 默认在默认连接上运行。若要在其他连接上运行查询，请先用 `db::connection` 按名称获取连接，并将其作为第一个参数传入：

```rust
use laravel::db;

let reporting = db::connection("reporting")?;
let month = "2026-10";

let totals = db::query!(
    reporting,
    "SELECT region, SUM(total) FROM sales WHERE month = {month} GROUP BY region"
)
.select()
.await?;
```

`db::default_connection()` 返回默认连接。连接句柄克隆开销极低，且在首次查询运行前不会打开连接池。由于 Laravel 不会跨数据库引擎翻译原生 SQL，在编写特定数据库的 SQL 时可以匹配 `connection.driver()`：

```rust
use laravel::db::{self, Driver};

let connection = db::default_connection()?;

let version = match connection.driver() {
    Driver::Postgres => db::query!(connection, "SELECT version()")
        .scalar::<String>()
        .await?,
    Driver::MySql | Driver::MariaDb => db::query!(connection, "SELECT VERSION()")
        .scalar::<String>()
        .await?,
    Driver::Sqlite => db::query!(connection, "SELECT sqlite_version()")
        .scalar::<String>()
        .await?,
};
```

<a name="scoped-default-connections"></a>
### 作用域默认连接

有些应用为每个租户分配独立数据库，因此同一次请求中的所有查询都必须发往该租户的连接。`db::using_connection` 会在一个 Future 运行期间临时切换默认连接，作用域内的所有查询（包括查询构造器和模型查询）都会自动使用该连接：

```rust
use laravel::db;

db::using_connection("tenant_42", async {
    let count = db::query!("SELECT COUNT(*) FROM projects").scalar::<i64>().await?;

    // ...

    Ok::<_, laravel::Error>(())
})
.await?;
```

Future 结束后，默认连接会恢复原状。通过 `task::spawn` 启动的子任务会继承该连接覆盖，但原生 Tokio 任务不会。

<a name="laziness-and-dynamic-connections"></a>
### 运行时动态添加连接

你可以通过注入 `DatabaseManager` 在运行时动态注册和移除命名连接。调用 `add_connection` 会延迟注册连接（在首次查询前不打开连接池），调用 `remove_connection` 则会注销连接并在所有活跃查询结束后关闭其连接池：

```rust
use laravel::config::database::ConnectionConfig;
use laravel::container::Inject;
use laravel::db::DatabaseManager;

pub async fn connect_shard(database: Inject<DatabaseManager>, shard: &str, url: String) {
    database.add_connection(shard, ConnectionConfig::new(url));
}

pub async fn disconnect_shard(database: Inject<DatabaseManager>, shard: &str) {
    database.remove_connection(shard);
}
```

已注册的连接会一直保留在 `DatabaseManager` 中直到被移除，因此请控制命名连接的数量。对于一次性或临时连接（例如从客户提供的数据库导入数据），请改用 `database.connect`，它会创建一个未注册的临时连接，当句柄被丢弃时连接池会自动关闭：

```rust
use laravel::config::database::ConnectionConfig;
use laravel::container::Inject;
use laravel::db::{self, DatabaseManager};

pub async fn import_from(
    database: Inject<DatabaseManager>,
    url: String,
) -> laravel::Result<i64> {
    let external = database.connect(ConnectionConfig::new(url))?;

    let count = db::query!(external, "SELECT COUNT(*) FROM customers")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);

    Ok(count)
}
```

<a name="read-and-write-connections"></a>
## 读写分离连接

随着业务流量增长，你可能希望将 `SELECT` 语句发往只读副本，而将所有写入操作发往主库。请在 `DB_READ_HOSTS` 中列出所有只读副本的主机名（用英文逗号分隔）：

```ini
DATABASE_URL=postgres://app:secret@primary.internal/app
DB_READ_HOSTS=replica-1.internal,replica-2.internal:5433
DB_STICKY=true
```

每个副本都会复用 `DATABASE_URL` 中的凭据、数据库名和选项，仅替换主机名（以及你指定的端口）。Laravel 会为每个新连接随机挑选一个副本。

有时副本需要独立的凭据（例如只读账号）或不同的数据库名。此时只需在该项中填写完整的 URL 而非主机名，Laravel 会按原样使用该 URL。你可以在同一个列表中混用这两种写法：

```ini
DATABASE_URL=postgres://app:secret@primary.internal/app
DB_READ_HOSTS=replica-1.internal,postgres://reader:secret@replica-2.internal/app
```

如果服务商为主库提供了独立的写入端点（例如故障切换时自动指向新主库的写入 URL），请将其设置在 `DB_WRITE_URL`。写入和事务将使用 `DB_WRITE_URL`，而仅填主机名的副本依然从 `DATABASE_URL` 继承凭据、数据库名和选项：

```ini
DATABASE_URL=postgres://app:secret@db.internal/app
DB_WRITE_URL=postgres://app:secret@writer.db.internal/app
DB_READ_HOSTS=reader-1.db.internal,reader-2.db.internal
```

同一连接上的所有 URL 必须使用相同的数据库驱动，不能将 PostgreSQL 主库与 MySQL 副本混配。刷新数据库的测试依然使用 `DATABASE_URL` 创建测试数据库。

上述环境变量用于配置默认连接。若要为其他连接配置副本或在代码中配置，请在 `src/config/database.rs` 中为连接设置 `read` 端点（以及可选的 `write` 端点）：

```rust
use laravel::config::database::{ConnectionConfig, Endpoint};

database.add_connection(
    "reporting",
    ConnectionConfig::new("postgres://app:password@reporting/app")
        .read(Endpoint::hosts(["reporting-replica-1", "reporting-replica-2"]))
        .sticky(true),
);
```

`Endpoint::hosts` 保留连接的凭据、数据库和选项，仅替换主机名；如需使用不同凭据，请改用 `Endpoint::new(url)`。若要从自定义环境变量读取与 `DB_READ_HOSTS` 格式相同的列表，请使用 `env.get::<Endpoint>("REPORTING_READ_HOSTS")`。

如果在代码中配置默认连接并调用 `apply_env`，已设置的环境变量会覆盖对应项，未设置的环境变量则保留代码中的配置。

Laravel 会根据调用的查询方法自动路由：`select`、`select_one`、`scalar` 和游标从副本读取；写入操作、returning 方法以及事务内的所有查询则使用主库（若设置了 `DB_WRITE_URL` 则用之，否则使用 `DATABASE_URL`）。原生查询、查询构造器和模型均遵循此规则。

只读副本可能会短暂落后于主库。启用 `sticky` 后，一旦某个请求、队列任务或控制台命令在连接上执行了写入，该请求、任务或命令剩余期间的所有后续读取都会自动走主库，确保总能读到自己刚写入的数据。若要强制单条查询从主库读取（例如读取刚由另一个请求写入的行），请调用 `use_write_connection`：

```rust
use laravel::db;

let id = 42_i64;

let order = db::query!("SELECT * FROM orders WHERE id = {id}")
    .use_write_connection()
    .select_one()
    .await?;
```

若要在当前请求剩余期间将所有读取都发往主库，请在连接上调用 `use_write_connection_when_reading(true)`。

<a name="preventing-stale-database-reads"></a>
### 跨请求防止读取过期数据

如果用户更新了一篇文章并立即刷新页面，只读副本可能仍显示旧标题，因为 `sticky` 选项在更新请求结束时就失效了。若要在副本追上同步期间将用户的后续请求也导向主库，请在 `src/app.rs` 的 `web` 中间件组末尾添加 `PreventStaleDatabaseReads`：

```rust
use laravel::http::middleware::PreventStaleDatabaseReads;

.with_middleware(|middleware, _| {
    middleware.web(|web| {
        web.append(PreventStaleDatabaseReads::default());
    });
})
```

在默认连接执行写入后的 2 秒内，该中间件会将同一 Session 发起的请求在该连接上的读取导向主库。如果副本同步需要更长时间，可以传入自定义时长：

```rust
use laravel::time::ToSpan;

web.append(PreventStaleDatabaseReads::new(5.seconds()));
```

该中间件必须在 `StartSession` 之后运行。使用数据库 Session 驱动时，即使在该中间件运行之前，Laravel 也会从主库加载 Session。其他 Session 和其他连接的读取仍保持原有的读写分离路由。

<a name="query-diagnostics"></a>
## 监听查询事件

若想监控应用执行的每一条查询（例如记录慢查询），可以在 `src/app.rs` 的 `booted` 回调或服务提供者的 `boot` 方法中使用 `db::listen` 注册监听器：

```rust
use laravel::db;
use laravel::time::ToSpan;

.booted(async |_| {
    db::listen(|query| {
        if query.elapsed > 500.milliseconds() {
            let types: Vec<_> = query
                .bindings
                .iter()
                .map(|binding| binding.type_name)
                .collect();

            tracing::warn!(
                connection = %query.connection,
                sql = %query.sql,
                bindings = ?types,
                elapsed = %query.elapsed,
                location = %query.location,
                "Slow query",
            );
        }
    });
})
```

监听器会为所有连接上每条成功执行的查询（包括[事务](#transactions)的开启、提交、回滚和保存点）收到一个 `QueryInfo`，其中暴露了 `connection`、`sql`、`elapsed`、`location` 和 `bindings`。`query.bindings` 中的每一项都提供参数的 Rust `type_name`，而 `value` 默认保持为 `None`，以确保密码和令牌不会泄露到日志中。

<a name="native-sqlx-access"></a>
## 原生 SQLx 访问

当你需要使用 Laravel 未封装的数据库特性（例如仅单一数据库支持的数据类型）时，可以直接使用 SQLx。Laravel 将其重导出为 `laravel::db::sqlx`。`db::default_connection_for` 和 `db::connection_for` 会返回指定驱动的连接，其查询通过 `bind` 绑定参数并返回 SQLx 原生行：

```rust
use laravel::db::{self, sqlx::{Postgres, Row}};

let connection = db::default_connection_for::<Postgres>()?;

let rows = connection
    .query("SELECT name FROM users WHERE tags @> $1")
    .bind(vec!["beta"])
    .select()
    .await?;

let names = rows.iter().map(|row| row.try_get("name")).collect::<Result<Vec<String>, _>>()?;
```

PostgreSQL 使用 `$1`、`$2` 等编号占位符，MySQL 和 SQLite 则使用 `?`。若要直接调用 SQLx 自身的查询函数，可以使用 `acquire` 从连接池借出一个原生连接（它会在丢弃时归还到连接池，因此用完请尽快释放）：

```rust
let mut native = connection.acquire().await?;

let count: i64 = db::sqlx::query_scalar("SELECT count(*) FROM users")
    .fetch_one(&mut *native)
    .await?;
```

如果你在这种连接上开启了事务，请改在 `tx.native()` 上运行 SQLx 查询，使其加入该事务。

在原生连接上运行的查询会绕过 Laravel 的查询监听器和粘性读取（sticky reads）。通过原生连接在粘性连接上执行写入后，请手动调用 `connection.set_record_modification_state(true)`。

<a name="testing"></a>
## 测试

涉及数据库的测试需要有数据表可供查询，并且每次测试都需要干净的初始状态。新应用在 `src/testing.rs` 中调用了 [`refresh_database`](testing.md#refreshing-the-database)，使每个测试都在迁移后的库上运行并在结束时回滚。有关测试中数据库断言、数据填充和刷新数据库的完整介绍，请参阅[测试数据库](testing.md#testing-the-database)。
