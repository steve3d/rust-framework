# 数据库：表结构构造器

- [简介](#introduction)
- [数据表操作](#tables)
    - [创建表](#creating-tables)
    - [修改表](#changing-tables)
    - [重命名与删除表](#renaming-and-dropping-tables)
    - [表选项](#table-options)
- [列操作](#columns)
    - [列类型](#column-types)
    - [列修饰符](#column-modifiers)
    - [默认值](#defaults)
    - [生成列](#generated-columns)
    - [修改列](#changing-columns)
    - [重命名与删除列](#renaming-and-dropping-columns)
- [索引](#indexes)
    - [创建索引](#creating-indexes)
    - [重命名与删除索引](#renaming-and-dropping-indexes)
- [外键约束](#foreign-keys)
    - [关闭外键检查](#turning-foreign-key-checks-off)
- [检查约束（Check Constraints）](#check-constraints)
- [向量列](#vector-columns)
- [修改大型数据表](#changing-large-tables)
- [检查表结构](#inspecting-the-schema)

<a name="introduction"></a>
## 简介

不同数据库引擎对 `CREATE TABLE` 和 `ALTER TABLE` 的 DDL 语法略有差异，因此为 PostgreSQL 编写的原生建表 SQL 在本地测试使用的 SQLite 上可能会执行失败。Laravel 的表结构构造器（Schema Builder）让你只需在 Rust 中定义一次表、列和索引，框架会自动为 PostgreSQL、MySQL、MariaDB 和 SQLite 生成各自兼容的 SQL。

大多数表结构变更都写在[数据库迁移](migrations.md)中。你可以在迁移的事务对象上调用 `schema()` 来创建或修改表：

```rust
// database/migrations/2026_10_27_143000_create_posts_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("posts", |table| {
            table.id();
            table.foreign_id("user_id").constrained().cascade_on_delete();
            table.string("title");
            table.string("slug").unique();
            table.text("body").nullable();
            table.timestamp("published_at").nullable();
            table.timestamps();

            table.index(["user_id", "published_at"]);
        })
        .await
}
```

每次表结构操作都会在你 `.await` 时立即执行，因此如果需要在 `migrate` 函数中执行多条语句，只需再次调用 `tx.schema()`：

```rust
tx.schema().drop_if_exists("drafts").await?;
tx.schema().rename("articles", "posts").await?;
```

如果想在不执行操作的情况下查看生成的 SQL，请调用 `to_sql()` 而不是 await 它。

<a name="tables"></a>
## 数据表操作

<a name="creating-tables"></a>
### 创建表

若要创建新表，请向 `create` 传入表名和一个闭包。闭包会接收一个 `Blueprint` 实例，用于定义表的列、索引和约束：

```rust
tx.schema()
    .create("flights", |table| {
        table.id();
        table.string("name");
        table.string("airline");
        table.timestamps();
    })
    .await?;
```

<a name="changing-tables"></a>
### 修改表

若要修改现有表，请传入表名和 `Blueprint` 闭包调用 `alter`。在 `alter` 中定义新列会将其添加到表中，而 `rename_column` 和 `drop_column` 等方法则用于修改现有列：

```rust
tx.schema()
    .alter("users", |table| {
        table.integer("votes").default(0);
        table.rename_column("bio", "about");
        table.drop_column("legacy_flags");
    })
    .await?;
```

SQLite 不支持原地执行某些修改（例如更改列类型或添加外键）。对于这类操作，Laravel 会自动重建整张表，同时完整保留原有的数据行和索引。

<a name="renaming-and-dropping-tables"></a>
### 重命名与删除表

使用 `rename` 重命名现有表，使用 `drop` 或 `drop_if_exists` 删除表及其数据：

```rust
tx.schema().rename("posts", "articles").await?;
tx.schema().drop("articles").await?;
tx.schema().drop_if_exists("drafts").await?;
```

如果表不存在，`drop` 会返回错误，而 `drop_if_exists` 则会静默成功。由于重命名表不会自动重命名其已有的索引或外键（例如 `posts_user_id_foreign`），在后续迁移中删除它们时请继续使用其原始名称。

<a name="table-options"></a>
### 表选项

你可以在 `create` 内部配置以下表选项。MySQL 和 MariaDB 支持所有选项，其他数据库则会忽略不支持的选项：

| 方法 | 作用 |
| --- | --- |
| `table.temporary()` | 创建仅当前数据库会话可见的临时表 |
| `table.engine("InnoDB")` | 设置 MySQL 和 MariaDB 的存储引擎 |
| `table.charset("utf8mb4")` | 设置 MySQL 和 MariaDB 的默认字符集 |
| `table.collation("utf8mb4_unicode_ci")` | 设置 MySQL 和 MariaDB 的默认排序规则 |
| `table.comment("Blog posts")` | 在 PostgreSQL、MySQL 和 MariaDB 上添加表注释（在 `alter` 中同样可用） |

<a name="columns"></a>
## 列操作

<a name="column-types"></a>
### 列类型

表结构构造器提供了向表蓝图添加各种常见列类型的方法。除标注 `()` 的方法外，每个方法均接收列名作为参数：

| 方法 | 列类型说明 |
| --- | --- |
| `id()` | 名为 `id` 的自增大整数主键 |
| `increments`, `big_increments`, `medium_increments`, `small_increments`, `tiny_increments` | 对应位宽的自增整数主键 |
| `integer`, `big_integer`, `medium_integer`, `small_integer`, `tiny_integer` | 对应位宽的整数列 |
| `float`, `double` | 浮点数 |
| `decimal(name, total, places)` | 总位数为 `total`、小数位为 `places` 的精确小数 |
| `boolean` | 布尔值 |
| `char`, `string` | 最多 255 个字符的文本，可通过 `.length(n)` 指定其他长度 |
| `tiny_text`, `text`, `medium_text`, `long_text` | 更长的文本（仅 MySQL 和 MariaDB 区分这些尺寸） |
| `enumeration(name, ["draft", "published"])` | 限定为所列允许值的文本 |
| `set(name, values)` | MySQL 和 MariaDB 的 `set` 类型 |
| `json`, `jsonb` | JSON 文档（仅 PostgreSQL 区分 `jsonb`） |
| `date`, `time`, `time_tz` | 日历日期或一天中的时间（仅 PostgreSQL 存储 `time_tz` 的时区） |
| `date_time` | 不含时区的挂钟日期时间（例如无论在哪里都在 9:00 举行的预约） |
| `timestamp` | 瞬时时间戳，Laravel 以 UTC 写入：PostgreSQL 上为 `timestamp`，MySQL、MariaDB 和 SQLite 上为 `datetime` |
| `timestamps()` | 可空的 `created_at` 和 `updated_at` 时间戳 |
| `soft_deletes()` | 可空的 `deleted_at` 时间戳 |
| `year` | 年份 |
| `binary` | 二进制数据 |
| `uuid`, `ulid` | UUID 或 ULID |
| `foreign_id`, `foreign_uuid`, `foreign_ulid` | 关联其他表的外键列，用于配合[外键约束](#foreign-keys) |
| `ip_address`, `mac_address` | 网络地址，以文本形式存储 |
| `geometry`, `geography` | 空间地理数据（PostgreSQL 需要 PostGIS 扩展） |
| `vector(name, dimensions)` | 用于[向量列](#vector-columns)的定长嵌入向量 |
| `morphs`, `uuid_morphs`, `ulid_morphs` 及其 `nullable_` 变体 | 创建 `{name}_type` 和 `{name}_id` 列并为两者建立索引 |
| `remember_token()` | 可空的 100 字符 `remember_token` 列 |

无论是映射到[模型](models.md)还是 [`db::FromRow`](database.md#mapping-rows-to-structs) 结构体，每一列在所有受支持的数据库上都会解码为相同的 Rust 类型：

| 列 | Rust 类型 |
| --- | --- |
| `id`、`foreign_id` 及各整数类型 | `i64`，或更小的整数如 `i32` |
| `float`、`double` | `f64` |
| `decimal` | `laravel::numeric::Decimal` |
| `boolean` | `bool` |
| `char`、`string`、文本类型、`enumeration`、`set`、`mac_address` | `String` |
| `json`、`jsonb` | `serde_json::Value`，或 `db::Json<T>` 包装的自定义类型 |
| `date` | `laravel::time::civil::Date` |
| `time`、`time_tz` | `laravel::time::civil::Time` |
| `timestamps()`、`soft_deletes()` 及其他日期时间类型 | `laravel::time::Timestamp`，或挂钟时间 `civil::DateTime` |
| `year` | `i32` |
| `binary` | `Vec<u8>` |
| `uuid`、`foreign_uuid` | `laravel::str::Uuid` |
| `ulid`、`foreign_ulid` | `laravel::str::Ulid` |
| `ip_address` | `std::net::IpAddr` |
| `vector` | `laravel::db::Vector` |

当列标记为 `.nullable()` 时，请用 `Option<T>` 包裹对应的 Rust 字段类型。

<a name="column-modifiers"></a>
### 列修饰符

列默认是 `NOT NULL` 的。通过链式调用列修饰符来自定义列定义：

```rust
tx.schema()
    .alter("users", |table| {
        table.string("nickname").length(50).nullable().comment("Shown next to posts");
    })
    .await?;
```

| 修饰符 | 作用 |
| --- | --- |
| `.nullable()` | 允许 `NULL` |
| `.default(value)` | 设置插入时省略该列所使用的[默认值](#defaults) |
| `.use_current()` | 将日期或时间列的默认值设为当前时间 |
| `.use_current_on_update()` | 在 MySQL 和 MariaDB 上，当行更新时自动将时间戳设为当前时间 |
| `.stored_as(expr)`, `.virtual_as(expr)` | 定义[生成列](#generated-columns) |
| `.unsigned()` | 在 MySQL 和 MariaDB 上将整数设为无符号 |
| `.auto_increment()` | 将整数设为自增列，同时使其成为主键 |
| `.starting_value(1000)` | 在 PostgreSQL、MySQL 和 MariaDB 上设置自增列的起始值 |
| `.length(n)` | 设置 `string`、`char` 或 `binary` 列的长度 |
| `.precision(n)` | 设置时间列秒的小数位数（覆盖连接的[时间精度](database.md#time-precision)），或设置浮点数位数 |
| `.comment(text)` | 在 PostgreSQL、MySQL 和 MariaDB 上添加列注释 |
| `.charset(name)`, `.collation(name)` | 在 MySQL 和 MariaDB 上设置文本列的字符集或排序规则 |
| `.after(column)`, `.first()` | 在 MySQL 和 MariaDB 上指定新列的放置位置 |
| `.invisible()` | 在 MySQL 和 MariaDB 上使列不出现在 `select *` 结果中 |
| `.instant()`, `.lock(Lock::None)` | 在 MySQL 和 MariaDB 上修改[大表](#changing-large-tables)时不复制行或不阻塞写入 |
| `.primary()`, `.unique()`, `.index()`, `.full_text()`, `.spatial_index()` | 为该列添加[索引](#indexes) |

若要在 MySQL 和 MariaDB 上将多个新列紧接在某一列之后插入，请使用 `table.after(column, |table| { .. })`，其中的每一列都会依次排在前一列之后：

```rust
table.after("password", |table| {
    table.string("address_line1");
    table.string("address_line2").nullable();
    table.string("city");
});
```

<a name="defaults"></a>
### 默认值

当插入操作省略某列时，默认值会自动填充该列。`.default` 既接收字面量值，也接收原生表达式。像 `0`、`false` 或 `"draft"` 这样的字面量会针对当前数据库进行转义，而 `db::raw!` 表达式则会原样输出：

```rust
use laravel::db;

tx.schema()
    .create("flights", |table| {
        table.id();
        table.string("status").default("scheduled");
        table.integer("seats").default(180);
        table.boolean("international").default(false);
        table.json("movies").default("[]");
        table.date("booked_on").default(db::raw!("current_date"));
    })
    .await?;
```

在模型字段上标注 [`#[default]`](models.md#table-and-column-names) 时，模型会读取列的数据库默认值。

<a name="generated-columns"></a>
### 生成列

生成列根据同一行中的其他列自动计算其值。传入由 `col` 构建的表达式调用 `stored_as` 或 `virtual_as`：

```rust
use laravel::db::col;

tx.schema()
    .create("line_items", |table| {
        table.id();
        table.integer("price");
        table.integer("quantity");
        table.integer("total").stored_as(col("price") * col("quantity"));
    })
    .await?;
```

`stored_as` 会在每次插入或更新行时计算并持久化该值；`virtual_as` 则在读取时动态计算（在 PostgreSQL 上需要 PostgreSQL 18 或更高版本）。

<a name="changing-columns"></a>
### 修改列

若要修改现有列的类型或属性，请在 `alter` 中重新定义该列并链式调用 `.change()`：

```rust
tx.schema()
    .alter("users", |table| {
        table.string("name").length(100).nullable().change();
    })
    .await?;
```

由于 `.change()` 会替换列的完整定义，请务必保留该列需要维持的所有修饰符；任何被省略的修饰符都会被移除（例如省略 `.nullable()` 会将可空列改回 `NOT NULL`）。

在 PostgreSQL 上修改列类型如果需要显式类型转换，请链式调用 `.using(...)` 转换现有数据：

```rust
use laravel::db;

table.date("birthday").change().using(db::raw!("birthday::date"));
```

<a name="renaming-and-dropping-columns"></a>
### 重命名与删除列

在 `alter` 中使用 `rename_column` 和 `drop_column` 重命名或删除表中的现有列：

```rust
tx.schema()
    .alter("users", |table| {
        table.rename_column("bio", "about");
        table.drop_column(["legacy_flags", "legacy_notes"]);
    })
    .await?;
```

`drop_column` 支持传入单个列名或列名列表。从复合索引中删除列时，MySQL 和 MariaDB 可能会在剩余列上保留该索引；如果希望在所有数据库上都移除该索引，请先显式删除索引。

此外，还可以使用 `drop_timestamps`、`drop_soft_deletes`、`drop_remember_token` 和 `drop_morphs` 删除由对应辅助方法创建的列。

<a name="indexes"></a>
## 索引

<a name="creating-indexes"></a>
### 创建索引

索引让数据库无需全表扫描即可定位匹配行，唯一索引还能防止重复值。你可以通过列修饰符为单个列添加索引，也可以在表蓝图上定义跨多列的复合索引：

```rust
tx.schema()
    .create("users", |table| {
        table.id();
        table.string("email").unique();
        table.foreign_id("team_id");
        table.timestamps();

        table.index(["team_id", "created_at"]);
    })
    .await?;
```

| 方法 | 索引类型 |
| --- | --- |
| `primary(columns)` | 主键 |
| `unique(columns)` | 唯一索引 |
| `index(columns)` | 普通索引 |
| `full_text(columns)` | 用于 [`db::search`](queries.md#full-text-search) 的全文索引（PostgreSQL、MySQL、MariaDB） |
| `spatial_index(columns)` | 空间索引（SQLite 除外） |
| `vector_index(column)` | 用于[向量列](#vector-columns)的余弦距离索引 |

Laravel 默认按 `{table}_{columns}_{kind}` 约定生成索引名，如 `users_email_unique` 或 `users_team_id_created_at_index`。也可以使用 `.name(..)` 指定自定义名称：

```rust
table.unique(["team_id", "email"]).name("users_team_email_unique");
```

若要指定特定索引算法（例如为 PostgreSQL `jsonb` 列指定 `gin`），请链式调用 `.algorithm(..)`：

```rust
table.index("attributes").algorithm("gin");
```

在 PostgreSQL 上，全文索引默认使用 `english` 分词配置。如需使用其他配置，请在索引上链式调用 `.language("simple")`，并在 [`db::search`](queries.md#full-text-search) 中传入相同语言以命中该索引。

<a name="renaming-and-dropping-indexes"></a>
### 重命名与删除索引

删除索引时，既可以传入显式索引名，也可以传入建立索引的列名列表让 Laravel 推导出约定名称：

```rust
tx.schema()
    .alter("users", |table| {
        table.drop_unique(["email"]);
        table.drop_index("users_team_id_created_at_index");
        table.rename_index("users_name_index", "users_display_name_index");
    })
    .await?;
```

除了 `drop_index` 和 `drop_unique`，表蓝图还提供了 `drop_full_text`、`drop_spatial_index`、`drop_vector_index` 以及 `drop_primary()`（由于表只有一个主键，无需参数）。

<a name="foreign-keys"></a>
## 外键约束

外键约束用于维护跨表的引用完整性。调用 `constrained` 会根据列名自动推断引用的目标表，因此 `user_id` 会自动关联 `users` 表的 `id`：

```rust
tx.schema()
    .create("posts", |table| {
        table.id();
        table.foreign_id("user_id").constrained().cascade_on_delete();
    })
    .await?;
```

使用 `references` 可显式指定目标表，`.column(..)` 可引用非 `id` 列，`foreign` 可定义复合外键。请务必将 `.nullable()` 等列修饰符放在 `constrained` 或 `references` 之前，因为后者会将构建器切换为外键约束定义：

```rust
table.foreign_id("author_id").nullable().references("users").null_on_delete();
table.foreign_uuid("team_uuid").references("teams").column("uuid");
table.foreign(["order_number"]).references("orders", ["number"]).cascade_on_update();
```

使用以下方法配置删除和更新时的级联行为：

| 方法 | 效果 |
| --- | --- |
| `cascade_on_delete()`, `cascade_on_update()` | 级联删除该行或更新其键值 |
| `restrict_on_delete()`, `restrict_on_update()` | 拒绝变更 |
| `null_on_delete()`, `null_on_update()` | 将外键设为 `NULL` |
| `no_action_on_delete()`, `no_action_on_update()` | 拒绝变更（在语句结束时检查） |

Laravel 按 `{table}_{columns}_foreign` 约定生成外键名（如 `posts_user_id_foreign`），也可通过 `.name(..)` 自定义。你可以按名称或按列名删除外键，或调用 `drop_constrained_foreign_id` 一步同时删除外键约束和对应的列：

```rust
table.drop_foreign("posts_user_id_foreign");
table.drop_foreign(["user_id"]);
table.drop_constrained_foreign_id("author_id");
```

<a name="turning-foreign-key-checks-off"></a>
### 关闭外键检查

在清空或填充关联表时，外键约束可能会迫使你费力安排执行顺序。`without_foreign_key_constraints` 会在一个关闭了外键检查的事务中运行回调，并在事务结束时自动恢复检查（即使回调返回错误也不例外）。可以在连接的 `schema()` 上调用它（例如在填充器或控制台命令中）：

```rust
use laravel::db;

db::default_connection()?
    .schema()
    .without_foreign_key_constraints(async |_| {
        db::table("posts").truncate().await?;
        db::table("users").truncate().await
    })
    .await?;
```

在 PostgreSQL 和 SQLite 上，事务提交前所有外键引用都必须重新处于有效状态。SQLite 会在提交时校验所有引用，而 PostgreSQL 仅对创建时带有 `.deferrable()` 的外键延迟检查。

<a name="check-constraints"></a>
## 检查约束（Check Constraints）

检查约束用于强制要求写入表的每一行都满足指定条件（例如商品价格绝不能为负）。任何违反约束的插入或更新都会被数据库拒绝。使用[查询构造器条件 API](queries.md#conditions)构建约束表达式：

```rust
use laravel::db::col;

tx.schema()
    .create("products", |table| {
        table.id();
        table.decimal("price", 8, 2);
        table.check("products_price_check", col("price").ge(0));
    })
    .await?;
```

若要移除现有的检查约束，请调用 `table.drop_check("products_price_check")`。

<a name="vector-columns"></a>
## 向量列

向量列用于存储定长嵌入向量，以支持[向量相似度](queries.md#vector-similarity)查询。支持安装了 `pgvector` 扩展的 PostgreSQL 以及 MariaDB 11.7 及以上版本。在 PostgreSQL 上，先在服务器安装 `pgvector`，然后调用 `ensure_vector_extension` 为当前数据库启用扩展；MariaDB 原生支持向量，可跳过该调用：

```rust
use laravel::db::Driver;

if tx.driver() == Driver::Postgres {
    tx.schema().ensure_vector_extension().await?;
}

tx.schema()
    .create("documents", |table| {
        table.id();
        table.string("title");
        table.vector("embedding", 3).index();
    })
    .await?;
```

维度数应与你的嵌入模型输出维度一致（本例使用的是[向量相似度示例](queries.md#vector-similarity)中的三维向量）。

在 `vector` 列上直接链式调用 `.index()` 会自动创建余弦距离向量索引（PostgreSQL 上为带 `vector_cosine_ops` 的 HNSW 索引，MariaDB 上为 `VECTOR INDEX ... DISTANCE=cosine`）。在 `alter` 中为已有列添加向量索引时，请调用 `table.vector_index("embedding")` 而非 `table.index("embedding")`。MariaDB 每张表最多支持对一个向量列建索引，且该列必须为 `NOT NULL`。

<a name="changing-large-tables"></a>
## 修改大型数据表

在空表上瞬间完成的变更，在繁忙的生产大表上可能会因为数据库重写数据行或锁表而阻塞数分钟。不同数据库引擎提供了各自的选项来保持表在变更期间可用。

在 PostgreSQL 上，常规建索引会阻塞表的写入直到索引构建完成。链式调用 `.online()` 会生成 `CREATE INDEX CONCURRENTLY`，从而允许写入继续进行。由于 PostgreSQL 不允许在事务内并发建索引，请将其放在接收 `&AnyConnection` 的[非事务迁移](migrations.md#running-a-migration-without-a-transaction)中（其他数据库会忽略 `.online()`）：

```rust
use laravel::db::AnyConnection;

pub async fn migrate(db: &AnyConnection) -> laravel::Result<()> {
    db.schema()
        .alter("users", |table| {
            table.index("last_seen_at").online();
        })
        .await
}
```

在 MySQL 和 MariaDB 上，链式调用 `.instant()` 仅更新表元数据而不复制数据行，即可完成增改删列操作。在列、索引或外键上链式调用 `.lock(..)` 可限制语句允许的锁级别：`Lock::None` 允许并发读写，`Lock::Shared` 允许并发读取。如果数据库无法在指定约束下执行操作，语句会直接失败而不会锁表或拷贝数据（其他数据库会忽略这两个选项）：

```rust
use laravel::db::schema::Lock;

tx.schema()
    .alter("orders", |table| {
        table.string("coupon").nullable().instant();
        table.index("coupon").lock(Lock::None);
    })
    .await?;
```

<a name="inspecting-the-schema"></a>
## 检查表结构

你可以在迁移或控制台命令中检查数据库现有的表、列和索引：

```rust
if !tx.schema().has_table("flights").await? {
    // ...
}

if tx.schema().has_column("users", "email").await? {
    // ...
}
```

| 方法 | 返回值 |
| --- | --- |
| `has_table(table)` | 表是否存在 |
| `has_column(table, column)`, `has_columns(table, columns)` | 表是否包含指定列，或包含全部指定列 |
| `has_index(table, index)`, `has_unique(table, index)` | 表是否包含指定名称或指定列上的索引/唯一索引 |
| `has_view(view)` | 视图是否存在 |
| `tables()`, `views()`, `types()` | 数据库的表、视图和 PostgreSQL 自定义类型列表 |
| `columns(table)`, `indexes(table)`, `foreign_keys(table)` | 表的列、索引和外键列表 |

列类型名和默认值表达式以各个数据库引擎的原生格式返回，因此在 PostgreSQL、MySQL、MariaDB 和 SQLite 之间会有所差异。
