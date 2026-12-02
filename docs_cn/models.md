# 数据库：模型

- [简介](#introduction)
- [声明模型](#declaring-models)
    - [表名与列名](#table-and-column-names)
    - [主键](#primary-keys)
    - [定义字段](#defining-fields)
    - [时间戳](#timestamps)
    - [枚举列](#enum-columns)
    - [JSON 列](#json-columns)
    - [跨多列的值](#values-over-several-columns)
- [检索模型](#retrieving-models)
    - [使用类型化列进行过滤](#filtering-with-typed-columns)
    - [聚合](#aggregates)
    - [与子查询比较](#comparing-with-subqueries)
    - [分页结果](#paginating-results)
    - [作用域](#scopes)
    - [分块与流式处理](#chunking-and-streaming)
    - [结果排序](#ordering-results)
    - [比较模型](#comparing-models)
- [路由模型绑定](#route-model-binding)
    - [自定义键](#customizing-the-key)
    - [嵌套模型](#nested-models)
- [创建模型](#creating-models)
    - [填充结构体](#fill-structs)
    - [必填列](#required-columns)
    - [同时创建关联模型](#creating-related-models-together)
    - [分步构建创建操作](#building-a-create-in-steps)
    - [查找或创建模型](#finding-or-creating-models)
    - [批量插入行](#inserting-many-rows)
    - [复制模型](#replicating-models)
- [更新模型](#updating-models)
    - [仅更新请求发送的字段](#updating-only-the-fields-a-request-sends)
    - [递增列值](#incrementing-a-column)
    - [分步构建更新操作](#building-an-update-in-steps)
    - [批量更新行](#updating-many-rows)
    - [从数据库重新加载](#reloading-from-the-database)
- [删除模型](#deleting-models)
- [序列化模型](#serializing-models)
- [钩子](#hooks)
- [事件](#events)
    - [静默事件](#muting-events)
    - [哪些写入会触发钩子和事件](#which-writes-run-hooks-and-events)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 内置了一个对象关系映射器（ORM），用于通过类型化的 Rust 结构体操作数据库。每张数据库表都有一个对应的模型，让你可以查询、插入、更新和删除记录，同时在编译期检查列名、关联关系和类型。

模型是一个带有 `#[model]` 注解的 Rust 结构体，其中每个字段映射到一列，每个实例代表一行。模型构建在与原生表相同的[查询构造器](queries.md)之上，并使用 `create!` 和 `update!` 宏来安全地写入更改。

在开始之前，请先[配置数据库连接](database.md#configuration)并使用[迁移](migrations.md)创建模型的数据表。模型文件存放在 `src/models/` 目录下，每个模型一个文件，与自带的 `User` 模型并列：

```rust
// src/models/post.rs
use laravel::model::{BelongsTo, model};
use laravel::time::Timestamp;

use crate::models::User;

#[model]
pub struct Post {
    pub id: i64,
    pub user_id: i64,
    pub title: String,
    pub body: Option<String>,
    #[default]
    pub votes: i64,
    #[default]
    pub views: i64,
    pub published_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,

    #[belongs_to]
    pub user: BelongsTo<User>,
}
```

`#[default]` 用于标记具有数据库默认值的列（例如 `votes` 和 `views`），这样你就可以在 `create!` 中省略这些字段，并接收数据库分配的默认值。`user` 字段不是数据库列；它定义了与文章作者用户之间的[关联关系](model-relationships.md#belongs-to)。

你可以直接在路由处理函数中查询模型：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn index() -> laravel::Result<Page> {
    let posts = Post::query()
        .filter(Post::votes.gt(100) & Post::published_at.is_not_null())
        .order_by(Post::published_at.desc())
        .get()
        .await?;

    Ok(inertia::render("Posts/Index", props! { posts }))
}
```

`Post::votes` 和 `Post::published_at` 是[类型化列](#filtering-with-typed-columns)。由于每一列都携带其 Rust 类型，将 `Post::votes` 与字符串进行比较会在编译期报错，而不会等到运行时才失败。

<a name="declaring-models"></a>
## 声明模型

将 `#[model]` 应用于具有命名[字段](#defining-fields)的结构体。每个字段的 Rust 类型决定了其对应列的读写方式，可空列则包装在 `Option<T>` 中。

`#[model]` 宏会自动派生 `Clone`、`Debug` 和 `Serialize`，因此你无需手动派生它们。若要控制哪些字段出现在 JSON 和 Inertia 响应中，请参阅[序列化模型](#serializing-models)。

<a name="table-and-column-names"></a>
### 表名与列名

Laravel 会按约定推断表名、主键和列名，因此大多数模型无需显式覆盖：

| 约定 | 规则 | 覆盖方式 |
| --- | --- | --- |
| 连接 | 默认连接 | `#[model(connection = "directory")]` |
| 表名 | 结构体名称的蛇形命名（snake_case）复数形式：`BlogPost` 对应 `blog_posts`，`Category` 对应 `categories` | `#[model(table = "people")]` |
| 主键 | `id` 字段 | 在其他字段上使用 `#[key]` |
| 列名 | 字段名称 | 在字段上使用 `#[column("is_admin")]` |
| 路由键 | 主键 | `#[model(route_key = "slug")]` |

```rust
use laravel::model::model;
use laravel::str::Uuid;

#[model(table = "people", connection = "directory", route_key = "slug")]
pub struct Person {
    #[key]
    pub uuid: Uuid,
    pub slug: String,
    #[column("is_admin")]
    pub admin: bool,
}
```

`#[model]` 会生成诸如 `query`、`find`、`create`、`update` 和 `delete` 等关联函数与方法，因此结构体字段不能复用这些名称。如果数据表中有一列名为 `query`，请将 Rust 字段命名为其他名称，并使用 `#[column("query")]` 进行注解。

<a name="primary-keys"></a>
### 主键

Laravel 根据主键字段的类型决定如何生成新的主键值。大多数表使用由数据库分配的自增 `i64` 主键：

| 主键类型 | 新主键生成方式 |
| --- | --- |
| `i64`、`i32` 及其他整数类型 | 由数据库分配，例如通过 `table.id()` 创建的自增列 |
| `Uuid` | `create` 会生成按时间排序的 UUID v7 |
| `Ulid` | `create` 会生成 ULID |
| `String` | 必须在创建模型时显式提供 |

<a name="defining-fields"></a>
### 定义字段

模型结构体上的每个字段都对应数据库表中的一列。可空列请包装在 `Option<T>` 中，而具有数据库默认值的列请使用 `#[default]` 注解，以便在创建记录时省略它们。

例如，`Invoice` 模型可以组合数字、精确小数、日历日期、IP 地址和时间戳：

```rust
use std::net::IpAddr;

use laravel::model::model;
use laravel::numeric::Decimal;
use laravel::str::Uuid;
use laravel::time::{Timestamp, civil::Date};

#[model]
pub struct Invoice {
    pub id: Uuid,
    pub number: String,
    pub subtotal: Decimal,
    #[default]
    pub paid: bool,
    pub due_on: Option<Date>,
    pub billed_from: Option<IpAddr>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
```

Laravel 开箱支持以下字段类型（对于可空列，任意类型都可以包装在 `Option<T>` 中）：

| Rust 类型 | 导入路径 | 列类型 |
| --- | --- | --- |
| `i8`, `i16`, `i32`, `i64` | Prelude | 有符号整数 |
| `u8`, `u16`, `u32`, `u64`, `usize` | Prelude | 无符号整数 |
| `f32`, `f64` | Prelude | 浮点数 |
| `Decimal` | `laravel::numeric::Decimal` | 精确[小数](database.md#decimals)（金额、费率） |
| `bool` | Prelude | 布尔值 |
| `String` | Prelude | 文本 / `VARCHAR` |
| `Vec<u8>` | Prelude | 二进制 / `BLOB` / `BYTEA` |
| `Timestamp` | `laravel::time::Timestamp` | 时间戳（`TIMESTAMPTZ` / `TIMESTAMP`） |
| `civil::Date`, `civil::Time`, `civil::DateTime` | `laravel::time::civil` | 日历日期、时间和日期时间 |
| `Uuid`, `Ulid` | `laravel::str` | UUID 与 ULID |
| `IpAddr`, `Ipv4Addr`, `Ipv6Addr` | `std::net` | IP 地址 |
| `Json<T>`, `serde_json::Value`, `#[derive(db::Json)]` | `laravel::db` | [JSON 列](#json-columns) |
| `#[derive(Enum)]` | Prelude | [枚举列](#enum-columns) |
| `Vector` | `laravel::db::Vector` | 向量嵌入（`pgvector` / MariaDB） |
| `Encrypted<T>` | `laravel::crypt::Encrypted` | [加密列](encryption.md#encrypting-model-columns) |
| `PasswordHash` | `laravel::hash::PasswordHash` | 哈希后的密码 |
| `RememberToken` | `laravel::auth::RememberToken` | 认证记住我令牌 |

<a name="timestamps"></a>
### Timestamps

如果你的模型定义了 `created_at` 和 `updated_at` 字段（类型为 `Timestamp` 或 `Option<Timestamp>`，以匹配 [`table.timestamps()`](schema.md#column-types)），Laravel 会在 `create!` 时自动填充两者，并在每次更新时刷新 `updated_at`。如果你在创建或更新时显式传入了时间戳，Laravel 会保留你的值，这在导入历史记录时非常有用。Laravel 会将模型时间戳截断到连接的[时间精度](database.md#time-precision)，使其与数据库存储的值保持一致。

模型查询方法（`update`、`increment` 和 `decrement`）也会维护 `updated_at`。批量 `insert` 调用和原生 [`db::table`](queries.md) 查询不会自动设置时间戳，因此在需要时请显式提供。

<a name="enum-columns"></a>
### 枚举列

要将 Rust 枚举存储在文本列中，请同时派生 `Enum` 与 `Clone`、`Debug`、`Serialize` 和 `Deserialize`。Laravel 会使用每个变体的 Serde 名称（例如配合 `#[serde(rename_all = "snake_case")]` 时存储为 `"pro"`）：

```rust
// src/models/customer.rs
use laravel::prelude::*;
use laravel::model::model;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Plan {
    Free,
    Pro,
}

#[model]
pub struct Customer {
    pub id: i64,
    pub email: String,
    pub plan: Plan,
}
```

枚举列可用于类型化查询和写入，例如 `Customer::plan.eq(Plan::Pro)` 和 `update!(customer { plan: Plan::Pro })`。要存储变体携带数据的枚举，请改用派生 [`db::Json`](#json-columns) 并将其存储在 JSON 列中。

<a name="json-columns"></a>
### JSON 列

当某一列存储结构化 JSON 数据（例如用户偏好设置或集成配置）时，请为该数据结构定义一个 Rust 结构体，并同时派生 `db::Json` 与 `Clone`、`Debug`、`Serialize` 和 `Deserialize`。在迁移中使用 `table.json(..)` 或 `table.jsonb(..)` 创建该列：

```rust
// src/models/user.rs
use laravel::db;
use laravel::model::model;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, db::Json)]
pub struct Preferences {
    pub theme: String,
    pub notifications: bool,
}

#[model]
pub struct User {
    pub id: i64,
    pub email: String,
    pub preferences: Preferences,
}
```

如果你不需要专用结构体，字段也可以使用 `Json<Vec<T>>`、`Json<HashMap<K, V>>` 或 `serde_json::Value`。

在创建带有 `db::Json` 字段的模型时，请在 `create!` 中传入变量，或将内联结构体字面量用圆括号括起来，以免被解析为嵌套的[关联模型](#creating-related-models-together)：

```rust
use laravel::model::create;

let preferences = Preferences {
    theme: "light".into(),
    notifications: true,
};

let mut user = create!(User { email: "taylor@laravel.com", preferences }).await?;
```

要替换整个 JSON 值，请将更新后的结构体传给 `update!`：

```rust
use laravel::model::update;

let mut preferences = user.preferences.clone();
preferences.theme = "dark".into();

update!(user { preferences }).await?;
```

要在不替换整个 JSON 文档的情况下原地更新单个嵌套键，请使用 `db::values!` 和箭头表示法（`column->key`）调用 `update_values`。在模型上调用 `update_values` 会在 SQL 中写入更改并原地重新加载模型，而在查询上调用它则会用单条语句更新所有匹配的行：

```rust
use laravel::db::values;

user.update_values(values! { "preferences->theme": "dark" }).await?;

User::query()
    .filter(User::id.eq(user.id))
    .update_values(values! { "preferences->notifications": false })
    .await?;
```

你还可以直接在类型化列上使用 `path` 按 JSON 键过滤模型（使用 `->` 分隔嵌套键，使用 `[n]` 索引数组），或使用 `json_contains` 和 `json_length` 检查 JSON 数组的成员和长度：

```rust
let dark_mode_users = User::query()
    .filter(User::preferences.path("theme").eq("dark"))
    .get()
    .await?;

let email_subscribers = User::query()
    .filter(User::preferences.path("notifications->email").eq(true))
    .filter(User::preferences.path("languages[0]").eq("en"))
    .get()
    .await?;
```

要了解更多关于 JSON 路径表达式、`json_contains` 和 `json_length` 的内容，请参阅[查询构造器的 JSON 列章节](queries.md#json-columns)。

<a name="values-over-several-columns"></a>
### 跨多列的值

当一个值跨越多个列时（例如包含金额和币种、需要分别求和与建索引的价格），可以在保存这些列的结构体上派生 `db::Embed`，并在模型字段上标记 `#[embed]`：

```rust
// src/models/order.rs
use laravel::db;
use laravel::model::model;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, db::Embed)]
pub struct Money {
    pub amount: i64,
    pub currency: String,
}

#[model]
pub struct Order {
    pub id: i64,
    #[embed]
    pub total: Money,
    #[embed(prefix = "refunded")]
    pub refunded: Money,
}
```

默认情况下，Laravel 会使用模型的字段名作为每个嵌入列的前缀，因此 `total` 映射到 `total_amount` 和 `total_currency`，而 `refunded` 映射到 `refunded_amount` 和 `refunded_currency`。传入 `#[embed(prefix = "")]` 可以直接使用嵌入结构体的字段名而不加前缀。嵌入结构体应同时派生 `Clone`、`Debug`、`Serialize`、`Deserialize` 和 `db::Embed`，且其每个字段都必须是有效的列类型。

传入单个 `Money` 值即可在 `create!`、`update!`、[填充结构体](#fill-structs)和查询更新中填充其所有底层列。在 `create!` 中请用圆括号包裹结构体字面量，以免被解析为嵌套的关联模型：

```rust
use laravel::model::{create, update};

let usd = |amount| Money { amount, currency: "USD".into() };

let mut order = create!(Order {
    total: usd(1500),
    refunded: (Money { amount: 0, currency: "USD".into() }),
})
.await?;

update!(order { refunded: usd(500) }).await?;
```

`Order::total` 会为每个嵌入字段暴露一个类型化列，使你可以过滤或提取单个子列，或者使用 `eq` 和 `ne` 一次性比较整个嵌入值：

```rust
let large_orders = Order::query()
    .filter(Order::total.amount.gt(1000))
    .get()
    .await?;

let currencies = Order::query()
    .pluck(Order::total.currency)
    .await?;

let price = Money { amount: 1500, currency: "USD".into() };

let matching = Order::query().filter(Order::total.eq(&price)).get().await?;
let others = Order::query().filter(Order::total.ne(&price)).get().await?;
```

更新时只会写入实际发生变化的子列，而 JSON 序列化会将该字段表示为嵌套对象（例如 `"total": { "amount": 1500, "currency": "USD" }`）。

<a name="retrieving-models"></a>
## 检索模型

声明模型并迁移其数据表后，你可以使用 `all` 检索表中的所有记录：

```rust
use crate::models::Post;

let posts = Post::all().await?;
```

若要进行过滤、排序、限制数量或[分页](pagination.md)，请使用 `Post::query()` 开启查询（它会包装模型表对应的[查询构造器](queries.md)），并以 `get` 结束：

```rust
let posts = Post::query()
    .filter(Post::published_at.is_not_null())
    .order_by(Post::published_at.desc())
    .limit(10)
    .get()
    .await?;
```

要按主键检索单个模型，请调用 `find`，它会返回 `Option<Post>`：

```rust
let post: Option<Post> = Post::find(1).await?;
```

如果你希望在找不到匹配行时返回 `404` 响应，请使用 `find_or_fail`。它会返回一个 `ModelNotFound` 错误，Laravel 会自动将其转换为 `404` 响应（为 JSON 客户端渲染 ``No query results for model `Post` with the key `1`.``，或为浏览器渲染 404 错误页面）：

```rust
use laravel::prelude::*;

use crate::models::Post;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<Post>> {
    // Returns a 404 response automatically if no post has this ID...
    let post = Post::find_or_fail(id).await?;

    Ok(Json(post))
}
```

当模型的 ID 像这样直接来自路由参数时，通常可以使用[路由模型绑定](#route-model-binding)来自动加载模型并返回 `404`。

要在单次查询中按主键检索多个模型，请向 `find_many` 传入一个主键列表：

```rust
let posts = Post::find_many([1, 2, 3]).await?;
```

要检索匹配条件的第一个模型，请使用 `first_where`，或在查询后链式调用 `first` 或 `first_or_fail`。与 `find_or_fail` 类似，`first_or_fail` 在没有匹配行时会响应 `404`：

```rust
let post = Post::first_where(Post::title.eq("Hello")).await?;

let post = Post::query()
    .filter(Post::votes.gt(100))
    .order_by(Post::published_at.desc())
    .first()
    .await?;

let post = Post::query()
    .filter(Post::slug.eq(slug))
    .first_or_fail()
    .await?;
```

当你已经拥有一组模型并需要获取它们的主键时，可以在切片或 `Vec` 上调用 `keys()` 按顺序提取：

```rust
let users = User::query()
    .order_by(User::name)
    .limit(10)
    .get()
    .await?;

let posts = Post::query()
    .filter(Post::user_id.is_in(users.keys()))
    .get()
    .await?;
```

要在不水合（hydrating）完整模型的情况下检索单列的值，请向 `pluck`（返回 `Vec<T>`）或 `value`（返回 `Option<T>`）传入类型化列。两者都会自动推断该列精确的 Rust 类型：

```rust
let titles = Post::query()
    .order_by(Post::title)
    .pluck(Post::title)
    .await?;

let title = Post::query()
    .filter(Post::id.eq(1))
    .value(Post::title)
    .await?;
```

> [!NOTE]
> 由于水合模型需要每一列的数据，因此模型查询总是会选中所有列，并且不暴露 `select` 或 `add_select`。若要包含来自关联记录的计算值（例如每篇文章的评论数），请使用 [`with_count` 及其他关联聚合](model-relationships.md#counting-related-rows)。若要仅将部分列查询到自定义结构体中，请改用 [`db::table`](queries.md#retrieving-rows)。

<a name="filtering-with-typed-columns"></a>
### 使用类型化列进行过滤

`#[model]` 会为结构体上的每个字段生成一个类型化列常量，例如 `Post::title` 和 `Post::votes`。每一列都提供经过类型检查的比较方法（如 `eq`、`ne`、`lt`、`gt`、`is_in` 和 `is_null`），因此将列与错误类型进行比较会在编译期报错：

```rust
let posts = Post::query()
    .filter(Post::user_id.eq(user.id))
    .filter(Post::votes.ge(10))
    .filter(Post::published_at.is_not_null())
    .get()
    .await?;

let selected = Post::query()
    .filter(Post::id.is_in([1, 2, 3]))
    .filter(Post::title.ne("Draft"))
    .get()
    .await?;
```

每个比较方法都接受拥有所有权的值、引用或同一类型的另一列；`String` 列还接受 `&str`，而 `Option<T>` 列接受 `T`。你可以使用 `&`、`|` 和 `!` 组合条件：

```rust
let posts = Post::query()
    .filter(Post::title.starts_with("Laravel") & Post::votes.ge(10))
    .filter(Post::updated_at.gt(Post::created_at))
    .order_by(Post::votes.desc())
    .get()
    .await?;
```

以下是类型化列上可用的所有比较和排序方法：

| 方法 | 适用列 | SQL |
| --- | --- | --- |
| `eq`, `ne`, `lt`, `le`, `gt`, `ge` | 所有列 | `=`, `<>`, `<`, `<=`, `>`, `>=` |
| `is_in(values)`, `is_not_in(values)` | 所有列 | `in (...)`、`not in (...)`。空的 `is_in` 不匹配任何行，空的 `is_not_in` 匹配所有行，而[子查询](#comparing-with-subqueries)匹配其返回的行 |
| `between(low, high)` | 所有列 | `between ... and ...` |
| `is_null()`, `is_not_null()` | `Option<T>` 列 | `is null`, `is not null` |
| `like(pattern)` | `String` 与 `Option<String>` 列 | `like`，其中 `%` 和 `_` 为通配符 |
| `like_case_sensitive(pattern)` | `String` 与 `Option<String>` 列 | 跨所有数据库区分大小写的 `like` |
| `starts_with`, `ends_with`, `contains` | `String` 与 `Option<String>` 列 | `like`，其中文本中的 `%` 和 `_` 仅匹配字面字符本身 |
| `is_past()`, `is_future()` | `Timestamp` 与 `Option<Timestamp>` 列 | `<` 或 `>` [当前时间](queries.md#dates) |
| `is_today()`, `is_before_today()`, `is_after_today()` | `Timestamp` 与 `Option<Timestamp>` 列 | 列的日期 `=`、`<` 或 `>` UTC 下的今天日期 |
| `asc()`, `desc()` | 所有列 | 排序方式 |

你也可以在查询构造器期望传入列的任何地方传入类型化列，包括 `order_by`、`pluck` 和 `group_by([Post::user_id])`。

当你需要类型化列无法建模的 SQL 条件时，可以将其与 `db::raw!` 结合使用：

```rust
use laravel::db;

let posts = Post::query()
    .filter(Post::votes.gt(100) & db::raw!("extract(dow from created_at) = 1"))
    .get()
    .await?;
```

<a name="aggregates"></a>
### 聚合

模型查询支持与 [`db::table`](queries.md#aggregates) 相同的聚合方法，包括 `count`、`exists`、`sum`、`avg`、`min` 和 `max`：

```rust
let published = Post::query()
    .filter(Post::published_at.is_not_null())
    .count()
    .await?;

let has_drafts = Post::query()
    .filter(Post::published_at.is_null())
    .exists()
    .await?;

let total_votes: Option<i64> = Post::query().sum(Post::votes).await?;
let average_votes: Option<f64> = Post::query().avg(Post::votes).await?;
let top_votes: Option<i64> = Post::query().max(Post::votes).await?;
```

<a name="comparing-with-subqueries"></a>
### 与子查询比较

有时你想比较的值位于另一张表中，或者需要对多行进行聚合计算。例如，你可能想列出在精选文章下发表过评论的用户所写的所有文章，或者票数高于全站平均票数的文章。与其先将这些值加载出来，不如在模型查询上调用 `select_column` 将其缩窄为单列或聚合表达式，再将其传给 `is_in` 或任意比较方法，让数据库将其作为子查询运行：

```rust
let commented = Comment::query()
    .join("posts", Post::id.eq(Comment::post_id))
    .filter(Post::featured.eq(true))
    .select_column(Comment::user_id);

let posts = Post::query()
    .filter(Post::user_id.is_in(commented))
    .get()
    .await?;

let average = Post::query().select_column(Post::votes.avg());

let popular = Post::query()
    .filter(Post::votes.gt(average))
    .get()
    .await?;
```

你可以传入任意类型化列、列聚合（`count`、`count_distinct`、`sum`、`avg`、`min`、`max`），或选择单列的 `db::table` 查询。

<a name="paginating-results"></a>
### 分页结果

当展示较长的模型列表时，在模型查询上调用 `paginate` 即可返回单页记录以及分页链接和总数：

```rust
let posts = Post::query()
    .filter(Post::published_at.is_not_null())
    .order_by(Post::published_at.desc())
    .paginate(15)
    .await?;
```

你还可以调用 `simple_paginate` 实现无需总数查询的“上一页/下一页”分页，或在大型数据集上调用 `cursor_paginate` 进行游标分页。要了解更多关于渲染分页链接、无限滚动和自定义分页 URL 的内容，请参阅[分页指南](pagination.md)。

<a name="scopes"></a>
### 作用域

如果你发现自己在多个查询中重复使用相同的过滤条件（例如热门文章或已发布文章），可以在模型上定义一个返回 `db::Condition` 的关联函数作为作用域，然后将其传入 `filter`：

```rust
use laravel::db::Condition;

impl Post {
    pub fn popular() -> Condition {
        Post::votes.gt(100)
    }

    pub fn is_published() -> Condition {
        Post::published_at.is_not_null()
    }
}

let posts = Post::query()
    .filter(Post::popular() & Post::is_published())
    .get()
    .await?;
```

由于 `#[model]` 会为每个字段定义一个类型化列常量，请为作用域起一个与列字段不同的名称（例如 `is_published` 而非 `published_at`）。

作用域也可以接收参数，例如按特定作者过滤文章：

```rust
impl Post {
    pub fn by(user: &User) -> Condition {
        Post::user_id.eq(user.id)
    }
}

let posts = Post::query()
    .filter(Post::by(&user) & Post::is_published())
    .get()
    .await?;
```

如果可复用的作用域除了过滤之外还需要应用排序、限制或预加载，请让它接收并返回 `Builder<Self>`，并使用 `scope` 链式调用到任意查询上：

```rust
use laravel::db::Builder;

impl Post {
    pub fn trending(query: Builder<Post>) -> Builder<Post> {
        query.filter(Post::votes.gt(10)).order_by(Post::votes.desc()).limit(10)
    }
}

let posts = Post::query()
    .filter(Post::is_published())
    .scope(Post::trending)
    .get()
    .await?;
```

<a name="chunking-and-streaming"></a>
### 分块与流式处理

当控制台命令或后台任务需要处理数以万计的模型时，一次性将它们全部加载到内存中是不现实的。相反，可以使用 `chunk_by_id` 分页流式处理模型，它按主键分页，因此即使在循环中更新或删除行也依然安全：

```rust
use laravel::stream::TryStreamExt;

let mut pages = Post::query().filter(Post::votes.eq(0)).chunk_by_id(100);

while let Some(posts) = pages.try_next().await? {
    for post in posts {
        post.delete().await?;
    }
}
```

`lazy_by_id` 会逐个模型地产出相同的分页结果，而 `chunk` 则使用查询自身的 `order_by` 子句进行分页。使用 `chunk_by_id_desc` 或 `lazy_by_id_desc` 可以按主键从高到低遍历。所有这些分块方法都会为每一页预加载通过 `with` 请求的任何[关联关系](model-relationships.md#eager-loading)。相比之下，`cursor` 通过单条查询流式传输单个行，因此无法预加载关联关系。

<a name="ordering-results"></a>
### 结果排序

要对模型查询排序，请向 `order_by` 传入类型化列（默认升序，或调用 `.desc()` 进行降序排列）。链式调用多个 `order_by` 会按顺序添加平局决胜条件：

```rust
let posts = Post::query()
    .order_by(Post::votes.desc())
    .order_by(Post::title)
    .get()
    .await?;
```

要按时间戳列排序，`latest` 按最新优先排序，`oldest` 按最旧优先排序：

```rust
let posts = Post::query().latest(Post::created_at).limit(10).get().await?;
```

有时你需要按自定义业务顺序而非字母或数字顺序对行进行排序。例如，工单队列应将紧急工单排在高优先级工单之前，尽管按字母顺序 `"urgent"` 排在 `"high"` 之后：

```rust
// src/models/ticket.rs
use laravel::prelude::*;
use laravel::model::model;
use laravel::time::Timestamp;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    Low,
    Medium,
    High,
    Urgent,
}

#[model]
pub struct Ticket {
    pub id: i64,
    pub priority: Priority,
    pub created_at: Timestamp,
}
```

使用 `in_order_of` 可以根据列值在给定列表中的位置对行进行排序。值不在列表中的任何行都会排在最后：

```rust
use crate::models::{Priority, Ticket};

let tickets = Ticket::query()
    .in_order_of(Ticket::priority, [Priority::Urgent, Priority::High])
    .order_by(Ticket::created_at)
    .get()
    .await?;
```

该查询会先返回紧急工单，其次是高优先级工单，最后是低优先级和中优先级工单（在每组内部按创建最早优先排序）。由于 `in_order_of` 会针对列进行类型检查，因此 `[Priority::Urgent]` 可以编译通过，而 `["urgent"]` 则会编译失败。

<a name="comparing-models"></a>
### 比较模型

要检查两个模型实例是否代表同一条数据库记录（例如检查评论作者是否也是文章作者），请调用 `is` 或 `is_not`。已加载的 `#[belongs_to]` 和 `#[has_one]` 关联关系直接支持这两个方法：

```rust
let post = Post::query()
    .with(Post::user)
    .with(Post::comments.with(Comment::user))
    .find_or_fail(id)
    .await?;

for comment in &post.comments {
    let from_author = comment.user.is(&post.user);
}
```

`is` 仅比较模型的主键和数据库连接，因此从 `archive` 连接加载的用户不会被视为与默认连接上具有相同主键的用户相等；而其他列被更新过的模型仍然与其原始记录匹配。如果你希望在每个字段上进行值级别的比较（例如在测试中），请派生 `PartialEq` 并使用 `==`。当 `#[belongs_to]` 关联关系尚未加载时，请直接比较外键（`post.user_id == user.id`）。

<a name="route-model-binding"></a>
## 路由模型绑定

查看或修改模型的路由通常会在 URL 中包含其主键，例如 `/posts/42`。你无需手动查询文章，只需将其声明为处理函数参数即可。Laravel 会从与蛇形命名结构体名称相匹配的路由参数中解析模型：`Post` 对应 `{post}`，`BlogPost` 对应 `{blog_post}`：

```rust
// src/routes/web.rs
route.get("/posts/{post}", posts::show);
```

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn show(post: Post) -> Page {
    inertia::render("Posts/Show", props! { post })
}
```

Laravel 会将该参数与模型的主键或配置的 `route_key` 进行匹配。找不到记录或值无法解析（例如针对 `i64` 主键访问 `/posts/hello`）时，系统会自动返回 `404` 响应。

你也可以直接将模型传给 `route!` 和 `redirect!`，以替代其原始主键：

```rust
// "/posts/42", or "/posts/hello-world" with route_key = "slug"
Ok(redirect!(posts::show, &post))
```

当一条路由绑定了两个相同模型类型的参数时（例如 `/users/{user}/friends/{friend}`），请将其中一个提取为 `user: User`，并使用 `request.model::<User>("friend").await?` 解析另一个。

<a name="customizing-the-key"></a>
### 自定义键

有时单条路由需要按不同的列来解析模型。例如，公开博客路由可能通过 `slug` 查找文章，而管理后台路由继续使用主键。在路由参数的冒号后指定列名，同时仍在处理函数中提取 `post: Post`：

```rust
// src/routes/web.rs
route.get("/blog/{post:slug}", blog::show);
route.get("/admin/posts/{post}", admin::posts::show);
```

Laravel 会使用该列的 Rust 类型来解析路由段，该类型必须是文本、整数、UUID 或 ULID。指定模型上不存在的字段名会返回 `500` 错误并指出未知字段名。

URL 生成会自动遵循每条路由的参数语法，因此传入同一个 `Post` 会为两条路由生成各自的正确 URL：

```rust
route!(blog::show, &post)?;         // "http://localhost/blog/hello-world"
route!(admin::posts::show, &post)?; // "http://localhost/admin/posts/42"
```

如果所有路由都应按同一列绑定某个模型，请改为像[表名与列名](#table-and-column-names)中所示那样在 `#[model]` 上设置 `route_key`。

<a name="nested-models"></a>
### 嵌套模型

路由可以将一个模型嵌套在另一个模型之下，例如 `/users/{user}/blog/{post:slug}`。当子参数使用[自定义键](#customizing-the-key)（如 `{post:slug}`）时，Laravel 会自动将文章的作用域限定在该用户下。请求其他用户的文章会返回 `404`，从而允许两个用户各自拥有 slug 为 `hello-world` 的文章：

```rust
route.get("/users/{user}/blog/{post:slug}", blog::show);

pub async fn show(user: User, post: Post) -> Page {
    inertia::render("Posts/Show", props! { user, post })
}
```

当子参数按主键绑定时（如 `/users/{user}/posts/{post}`），Laravel 默认会独立绑定它。要要求子模型必须属于父模型，请在路由或嵌套的 [`resource!`](routing.md#nested-resources) 上调用 `scope_bindings`：

```rust
route.get("/users/{user}/posts/{post}", posts::show).scope_bindings();

resource!(users::posts).scope_bindings();
```

要为整个路由组启用作用域绑定，请在 `group` 之前调用 `scope_bindings`：

```rust
route.scope_bindings().group(|route| {
    route.get("/users/{user}/posts/{post}", posts::show);
    route.get("/teams/{team}/members/{user}", members::show);
});
```

Laravel 会通过连接两个模型的[关联关系](model-relationships.md)来解析受作用域限制的子模型。首先，它会在父模型上查找与复数化子参数名匹配的关联关系（例如 `{post}` 对应 `User::posts`），支持 `#[has_one]`、`#[has_many]`、`#[belongs_to_many]` 以及[远程关联](model-relationships.md#has-many-through)。启用 `scope_bindings` 后，`/teams/{team}/members/{user}` 仅匹配该团队的成员，而 `/projects/{project}/deployments/{deployment}` 仅匹配属于该项目环境的部署。如果父模型没有匹配的关联名称，Laravel 会回退到子模型上指向父模型的 `#[belongs_to]` 关联，或两个模型之间的唯一关联。[多中取一（Has-one-of-many）](model-relationships.md#has-one-of-many)关联（如 `latest_order`）绝不会用于限定绑定作用域，且[带过滤条件的关联](model-relationships.md#filtered-relationships)（如 `admins`）绝不会覆盖无过滤条件的关联（如 `members`）。

父参数是紧邻子参数之前的参数，以其模型命名（例如 `User` 对应 `{user}`）。你也可以用子模型上的 `#[belongs_to]` 关联名称来命名父参数，例如当 `Post` 声明了 `author` 关联时使用 `{author}`：

```rust
use laravel::model::{BelongsTo, model};

#[model]
pub struct Post {
    pub id: i64,
    pub author_id: i64,
    pub title: String,
    #[belongs_to]
    pub author: BelongsTo<User>,
}
```

```rust
route.get("/authors/{author}/posts/{post}", posts::show).scope_bindings();
```

在此处理函数中，提取 `post: Post`，并使用 `request.model::<User>("author").await?` 查找作者。

如果两个模型之间存在多个关联且没有一个匹配参数名称，Laravel 会返回 `500` 错误并列出存在歧义的关联。如果两个模型之间不存在任何关联，子模型将不带作用域进行绑定。

要在带有自定义键的路由上禁用自动作用域绑定，请在路由或路由组上调用 `without_scoped_bindings`：

```rust
route.get("/users/{user}/blog/{post:slug}", blog::show).without_scoped_bindings();
```

路由级别的调用会覆盖其所属路由组的设置，因此 `scope_bindings` 组内的单条路由可以使用 `without_scoped_bindings` 选择退出，反之亦然。

<a name="creating-models"></a>
## 创建模型

`create!` 会插入一行数据，并返回填充了生成的主键、[时间戳](#timestamps)以及数据库默认值的已存储模型。下面的处理函数为当前登录用户创建一篇文章：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn store(Authenticated(user): Authenticated<User>) -> laravel::Result<Redirect> {
    let post = create!(Post { title: "My first post", user: &user }).await?;

    Ok(redirect!(posts::show, &post))
}
```

每个字段都会设置同名的列，任何被省略的列都会接收 `NULL` 或其数据库默认值。简写字段语法与标准 Rust 结构体字面量一致，并且 [`#[belongs_to]` 关联](model-relationships.md#belongs-to)接收关联模型，因此 `user: &user` 会填充 `user_id`。

每个字段都接受其列类型的值或可供克隆的引用，以及常见转换：`String` 接受 `&str`，`Option<T>` 接受 `T`，`Timestamp` 接受 `laravel::now()`，而 `PasswordHash` 接受明文密码或 [`Password`](hashing.md#password-fields)（Laravel 会在存储前使用 [`hash::make`](hashing.md) 对其进行哈希）。如果值与列不匹配，编译器错误会列出可接受的类型。

<a name="fill-structs"></a>
### 填充结构体

从请求输入创建模型时，客户端可能会提交表单中从未渲染过的字段。如果允许任意字段填充模型，攻击者就可以发送 `is_admin=1` 来提升自己的权限。

填充结构体（fill struct）会显式列出允许请求写入的列。使用 `#[laravel::input(fills = Post)]` 注解结构体以指定目标模型并派生 `Deserialize`、[`Validate`](validation.md) 和 `Fill`，然后在 `create!` 末尾展开 `..input`：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

#[laravel::input(fills = Post)]
#[validate(authenticated)]
pub struct NewPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[validate(required)]
    pub body: String,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let post = create!(Post { user: &user, ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

由于填充结构体只会写入你在其上声明的字段，客户端无法篡改诸如 `user_id` 之类的列。请为每个表单定义一个专用的填充结构体，其中仅包含允许该表单修改的字段。放在 `..input` 之前的显式字段会覆盖 `input` 中的值，这与 Rust 的结构体更新语法一致。

有两个字段属性用于自定义字段如何映射到模型：

- `#[fill(column = "nickname")]` 将表单字段映射到模型上不同名称的列。
- `#[fill(skip)]` 将该字段从模型写入中排除，这对于需要单独处理的额外输入（如 `tag_ids`）非常有用。

如果你在创建模型后还需要继续使用 `input`（例如读取带有 `#[fill(skip)]` 的字段），请改用 `..&input` 借用它。例如，下面的处理函数创建文章后，通过 [`#[belongs_to_many]` 关联](model-relationships.md#belongs-to-many)附加标签：

```rust
use crate::models::Tag;

#[laravel::input(fills = Post)]
#[validate(authenticated)]
pub struct NewPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[fill(skip)]
    #[serde(default)]
    #[validate(max_items(10), each(exists(Tag::id)))]
    pub tag_ids: Vec<i64>,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let post = create!(Post { user: &user, ..&input }).await?;

    post.tags().attach(&input.tag_ids).await?;

    Ok(redirect!(posts::show, &post))
}
```

`update!(post { ..&input })` 以及构建器的 `fill(&input)` 同样接受借用引用。

当构建仅提交已更改字段的部分更新接口时，请将可选表单字段包装在 `Sometimes<T>` 中。要了解更多，请参阅[仅更新请求发送的字段](#updating-only-the-fields-a-request-sends)。

要了解更多关于 `#[laravel::input]` 结构体、验证规则、授权和自定义错误消息的内容，请参阅[表单验证指南](validation.md#validation-quickstart)。

<a name="fill-structs-outside-a-request"></a>
#### 请求之外的填充结构体

当填充结构体并非来自 HTTP 请求时（例如由控制台命令或后台任务使用的领域结构体），请使用 `#[fills(Post)]` 直接派生 `Fill`；如果还需要使用 [`validate`](validation.md#validating-outside-a-request) 检查其字段，请同时加上 `Validate`：

```rust
use laravel::model::{Fill, create};
use laravel::validation::Validate;

use crate::models::{Post, User};

#[derive(Validate, Fill)]
#[fills(Post)]
pub struct PublishPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[validate(required)]
    pub body: String,
}

pub async fn publish(author: &User, input: PublishPost) -> laravel::Result<Post> {
    input.validate().await?;

    create!(Post {
        user: author,
        ..input
    })
    .await
}
```

<a name="required-columns"></a>
### 必填列

除非带有 `#[default]`、属于生成的主键或属于托管时间戳，否则每个非空列都是必填的。如果在 `create!` 中省略了必填列，编译会失败并显示列出缺失字段的消息：

```text
error[E0080]: evaluation panicked: can't create a `Post` without `user` (or `user_id`) and `title`
```

当必填列是由填充结构体、[`creating` 钩子](#hooks)或关联构建器（如 `user.posts()`）动态提供时，Laravel 会将检查推迟到运行时，并在缺失任何列时于执行插入前返回错误。你也可以像 [`first_or_create`](#finding-or-creating-models) 中所示那样，在字段末尾加上 `..` 来显式选择退出编译期检查。

<a name="creating-related-models-together"></a>
### 同时创建关联模型

在 `create!` 中为关联字段传入结构体字面量会自动插入该关联记录。Laravel 会先插入 `#[belongs_to]` 父记录，然后再插入主行以及 `#[has_one]`、`#[has_many]`、`#[belongs_to_many]` 和它们的[多态](model-relationships.md#polymorphic-relationships)关联记录：

```rust
use laravel::model::create;

use crate::models::{Post, User};

let post = create!(Post {
    title: "Hello",
    user: User { name: "Abigail", email: "abigail@laravel.com", password: "secret" },
})
.await?;
```

要一次性插入多个相同类型的模型，请向 `create!` 传入方括号列表，它会按顺序返回包含所创建模型的 `Vec`：

```rust
let posts = create!([
    Post { title: "One", user: &user },
    Post { title: "Two", user: &user },
])
.await?;
```

这两种形式都会将所有插入操作包装在单个事务中，任何失败都会回滚所有操作。返回的模型已经在内存中水合了新创建的关联关系，因此读取上面的 `post.user` 无需额外查询；而与父模型一起创建的子模型也已在其 `#[belongs_to]` 或 `#[morph_to]` 字段中持有该父模型。

<a name="building-a-create-in-steps"></a>
### 分步构建创建操作

当要设置的列取决于运行时条件时，请使用 `Post::create()` 返回的构建器来替代 `create!`。它为每个列和关联都暴露了 setter 方法，并提供了 `.fill(input)` 作为 `..input` 的构建器等价方法。下面这个版本的 `store` 处理函数会在作者邮箱已验证时立即发布文章：

```rust
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let mut create = Post::create().user(&user).fill(input);

    if user.email_verified_at.is_some() {
        create = create.published_at(laravel::now());
    }

    let post = create.await?;

    Ok(redirect!(posts::show, &post))
}
```

<a name="finding-or-creating-models"></a>
### 查找或创建模型

有时你希望检索匹配条件的现有记录，或在不存在匹配记录时将其插入（例如按邮箱查找用户）。向 `first_or_create` 传入一个条件以及一个 `create!` 表达式或填充结构体：

```rust
use laravel::model::create;

use crate::models::User;

let user = User::first_or_create(
    User::email.eq(email),
    create!(User { name, password, .. }),
)
.await?;
```

插入新行时，Laravel 会自动从查找条件中复制以 `&` 组合的任何 `eq` 值，因此你无需在 `create!` 中重复 `email`（末尾的 `..` 告诉 `create!` 该值由条件提供）。非等值子句（如 `gt` 或 `|`）仅用于查找。

`update_or_create` 接受相同的参数，但如果匹配行已存在，它会用提供的值更新该行，而不是原样返回：

```rust
let user = User::update_or_create(
    User::email.eq("taylor@laravel.com"),
    create!(User { name: "Taylor Otwell", password: "secret", .. }),
)
.await?;
```

当你需要知道记录是新建的还是原本就存在（例如仅在创建时发送欢迎邮件）时，请在 await 之前链式调用 `.found_or_created()`。它会返回 `FoundOrCreated::Created(model)` 或 `FoundOrCreated::Found(model)`：

```rust
use laravel::mail;
use laravel::model::FoundOrCreated;

use crate::mail::Welcome;

let user = User::first_or_create(User::email.eq(email), create!(User { name, password, .. }))
    .found_or_created()
    .await?;

if let FoundOrCreated::Created(user) = &user {
    mail::to(user).queue(Welcome::new(user)?).await?;
}

let user = user.into_model();
```

如果另一个并发请求在查找和插入之间抢先插入了该行，落败的请求会解析为 `Found`，从而确保欢迎邮件只发送一次。

请在查找列（如 `email`）上添加唯一索引，以防止并发请求插入重复行。有了唯一索引，Laravel 会捕获落败插入触发的约束冲突，并自动获取胜出的那一行。

<a name="inserting-many-rows"></a>
### 批量插入行

当导入大批量记录时，使用 `create!` 逐条插入会很慢，而且你很少需要返回每个水合后的模型。使用 `insert` 配合 `row!` 宏（或一组[填充结构体](#fill-structs)），即可在单条 SQL 语句中写入所有行并返回插入的行数：

```rust
use laravel::model::row;

use crate::models::User;

let inserted = User::insert(row!([
    User { email: "taylor@laravel.com", name: "Taylor", password: "secret" },
    User { email: "abigail@laravel.com", name: "Abigail", password: "secret" },
]))
.await?;
```

当插入动态记录列表（例如从 CSV 解析的行）时，请改用单行 `row!(User { .. })` 对每个条目进行映射：

```rust
let rows = imports.into_iter().map(|item| {
    row!(User {
        email: item.email,
        name: item.name,
        password: item.password,
    })
});

let inserted = User::insert(rows).await?;
```

`insert` 仍会自动设置时间戳并哈希 `PasswordHash` 列。`row!` 会在编译期验证必填列，而填充结构体会在语句执行前进行验证。

<a name="upserts"></a>
当部分传入的行可能已经存在时，请使用 `upsert` 在单条语句中插入新行并更新现有行。传入行数据、用于标识现有记录的唯一列，以及冲突时要更新的列：

```rust
let rows = row!([
    User { email: "taylor@laravel.com", name: "Taylor Otwell", password: "secret" },
    User { email: "jess@laravel.com", name: "Jess", password: "secret" },
]);

let affected = User::upsert(rows, [User::email], [User::name]).await?;
```

由于类型化列携带其 Rust 类型，Rust 数组只能接受相同类型的列。当按不同类型的列（例如 `String` 和 `Option<Timestamp>`）进行匹配或更新时，请改用元组：

```rust
// Same column types (`i64` and `i64`): pass an array...
Post::upsert(posts, [Post::id], [Post::votes, Post::views]).await?;

// Mixed column types (`String` and `Option<Timestamp>`): pass a tuple...
User::upsert(users, [User::email], (User::name, User::email_verified_at)).await?;
```

当匹配邮箱的用户已存在时，`upsert` 仅更新 `name` 和 `updated_at`，而保持所有其他列不变。PostgreSQL 和 SQLite 要求在标识列上建有唯一索引。MySQL 和 MariaDB 则使用表上的所有主键或唯一索引来检测冲突，与[查询构造器的 `upsert`](queries.md#upserts) 一致。

由于 `insert` 和 `upsert` 直接写入行而不水合模型，它们不会运行[钩子](#hooks)、分发[事件](#events)或创建嵌套关联模型（请改为传入诸如 `user: &user` 的现有父模型）。

<a name="replicating-models"></a>
### 复制模型

当你想创建一条与现有模型共享大多数属性的新记录时（例如将收货地址复制为账单地址），请在 `create!` 末尾展开 `..shipping.replicate()`，并仅覆盖存在差异的字段：

```rust
use laravel::model::create;

use crate::models::Address;

let shipping = create!(Address {
    kind: "shipping",
    line_1: "123 Example Street",
    city: "Victorville",
    state: "CA",
    postcode: "90001",
})
.await?;

let billing = create!(Address { kind: "billing", ..shipping.replicate() }).await?;
```

新行会获得全新的主键和时间戳，且位于 `..shipping.replicate()` 之前的任何字段都会覆盖复制过来的列。`shipping` 上已加载的关联关系不会被复制，因为订单等关联行仍链接到原始行；需要时请在新模型上[加载它们](model-relationships.md#loading-into-models-you-already-have)。创建构建器也通过 `.fill(shipping.replicate())` 接受副本。

要将特定列排除在复制之外使其回退到数据库默认值或 `NULL`，请链式调用 `.except(...)`，并传入数组（针对同类型列）或元组（针对混合类型）。例如，下面的处理函数复制一趟航班，但不复制其最后飞行时间或飞行员：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::Flight;

pub async fn duplicate(flight: Flight) -> laravel::Result<Redirect> {
    let copy = create!(Flight {
        ..flight.replicate().except((Flight::last_flown_at, Flight::last_pilot_id))
    })
    .await?;

    Ok(redirect!(flights::show, &copy))
}
```

<a name="updating-models"></a>
## 更新模型

`update!` 会修改现有模型，并仅写入发生变化的列以及 `updated_at`。例如，下面的处理函数通过[路由模型绑定](#route-model-binding)解析文章，并根据已验证的表单更新它：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::Post;

#[laravel::input(fills = Post)]
#[validate(anyone)]
pub struct EditPost {
    #[validate(required, max_length(255))]
    pub title: String,
}

pub async fn update(
    mut post: Post,
    Valid(input): Valid<EditPost>,
) -> laravel::Result<Redirect> {
    update!(post { published_at: laravel::now(), ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

字段赋值遵循与 `create!` 相同的规则：传入 `None` 会清空 `Option` 列，而为 `#[belongs_to]` 字段传入关联模型（如 `user: &other`）会更新 `user_id`。await 完成后，`post` 会在内存中反映更新后的值。如果实际上没有任何字段值发生变化，Laravel 会完全跳过查询、钩子和事件。

要在单次查询中更新多条记录，请参阅[批量更新行](#updating-many-rows)。

<a name="updating-only-the-fields-a-request-sends"></a>
### 仅更新请求发送的字段

当请求中省略 `Option` 字段时，它会写入 `NULL`。这与 HTML 表单的行为一致，因为 HTML 表单会提交所有字段并将空文本输入作为 `null` 发送。然而，JSON `PATCH` 请求或仅发送已更改字段的 Inertia 表单会省略未修改的字段，从而导致 `Option` 字段清空这些列。

为了区分被省略的字段和显式的 `null` 值，请将这些字段声明为 `Sometimes<T>`。被省略的字段会解码为 `Sometimes::Missing` 并被 `..input` 跳过，从而保留其原有的列值；而提交的字段会解码为 `Sometimes::Present`。对于 `Sometimes<Option<T>>` 字段，显式的 `null` 会解码为 `Present(None)` 并清空该列。例如，假设 `users` 表有一个可空的 `bio` 列：

```rust
use laravel::model::update;
use laravel::prelude::*;
use laravel::validation::Sometimes;

use crate::models::User;

#[laravel::input(fills = User)]
#[validate(authenticated)]
pub struct EditProfile {
    #[validate(required, max_length(255))]
    pub name: Sometimes<String>,
    #[validate(max_length(1000))]
    pub bio: Sometimes<Option<String>>,
}

pub async fn update(
    Authenticated(mut user): Authenticated<User>,
    Valid(input): Valid<EditProfile>,
) -> laravel::Result<Redirect> {
    update!(user { ..input }).await?;

    Ok(Redirect::back())
}
```

使用此表单时，发送 `{"name": "Taylor"}` 会更新 `name` 而不触及 `bio`，而发送 `{"bio": null}` 会清空 `bio` 而不触及 `name`。

验证会跳过请求中省略的任何 `Sometimes` 字段，因此 `name` 上的 `required` 意味着当该字段存在时其值不能为空。要了解更多关于验证规则和 `present()` 等辅助方法的内容，请参阅[请求可能省略的字段](validation.md#fields-a-request-may-leave-out)。

`create!` 也会跳过缺失的 `Sometimes` 字段，使这些列接收数据库默认值。对于创建表单必须始终提供的字段，请勿使用 `Sometimes`。

<a name="incrementing-a-column"></a>
### 递增列值

诸如文章浏览量之类的计数器经常会被并发请求同时更新。在 `update!` 中使用 `+=` 或 `-=` 会发出原子数据库更新（例如 `views = views + 1`），从而确保并发递增永远不会互相覆盖，并在之后更新内存中的模型：

```rust
update!(post { views += 1 }).await?;
update!(post { votes -= 1 }).await?;
```

`+=` 和 `-=` 适用于整数、浮点数和 `Decimal` 列。你也可以直接调用 `post.increment(Post::views, 1)` 或 `post.decrement(Post::votes, 1)`。

<a name="building-an-update-in-steps"></a>
### 分步构建更新操作

正如 `Post::create()` 会动态构建插入操作一样，`post.update()` 会返回一个构建器，为每一列暴露 setter 方法以及 `fill`、`increment` 和 `decrement`。例如，以下代码从表单更新文章，并在保存为草稿时清空 `published_at`：

```rust
use laravel::time::Timestamp;

let mut update = post.update().fill(&input);

if input.draft {
    update = update.published_at(None::<Timestamp>);
}

update.await?;
```

由于 `Option` 列的 setter 接受多种可选类型，请为 `None` 标注其内部类型（例如 `None::<Timestamp>`）。

<a name="updating-many-rows"></a>
### 批量更新行

当你需要对匹配查询的每条记录应用相同的更改（例如发布用户的所有草稿）时，请将查询传给 `update!` 而非单个模型，这样无需将行加载到内存中即可执行一条批量 `UPDATE` 语句：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn publish_drafts(
    Authenticated(user): Authenticated<User>,
) -> laravel::Result<Redirect> {
    update!(user.posts().filter(Post::published_at.is_null()) {
        published_at: laravel::now(),
    })
    .await?;

    Ok(Redirect::back())
}
```

`update!` 会返回受影响的行数。字段语法与单模型更新相同，因此拼写错误的列名和类型不匹配会在编译期失败，且 `views += 1`、`..input` 和 `user: &editor` 均可使用。除非你显式设置，否则 Laravel 也会自动更新 `updated_at`：

```rust
update!(Post::query().filter(Post::user_id.eq(old_author.id)) {
    user: &new_author,
})
.await?;

update!(Post::query().filter(!Post::published_at.is_null()) {
    views += 1,
})
.await?;
```

由于批量查询更新从不实例化模型，因此它们不会运行[钩子](#hooks)或分发[事件](#events)。当监听器必须为每条变更的记录接收事件时，请加载模型并逐个更新。

你也可以将关联查询（包括 `#[belongs_to_many]` 关联）传给 `update!`，或者使用 `update()`、`increment` 和 `decrement` 动态构建批量更新：

```rust
update!(post.tags() { featured: true }).await?;

Post::query()
    .filter(Post::published_at.is_null())
    .update()
    .published_at(laravel::now())
    .await?;

Post::query()
    .filter(!Post::published_at.is_null())
    .increment(Post::views, 1)
    .await?;
```

对于类型化 setter 无法表达的写入（例如更新单个 JSON 路径或在 SQL 中根据另一列计算列值），请使用 `db::values!` 调用 `update_values`。查询的过滤条件、表、连接和 `updated_at` 时间戳仍然生效，但列名和值类型不会在编译期检查：

```rust
use laravel::db::{col, values};

Post::query()
    .filter(Post::votes.gt(100))
    .update_values(values! { "options->theme": "dark", score: col("votes") * 2 })
    .await?;
```

模型也提供 `update_values`，它会更新该行并像 [`refresh`](#reloading-from-the-database) 一样重新加载它，使模型反映数据库写入的列：

```rust
post.update_values(values! { "options->theme": "dark" }).await?;
```

<a name="reloading-from-the-database"></a>
### 从数据库重新加载

如果在你加载记录之后，另一个请求、监听器或批量查询更新了该记录，可以使用 `fresh` 从数据库获取一个全新的 `Option<Post>`（若该行已被删除则返回 `None`），或者使用 `refresh` 原地重新加载当前模型及其所有[已加载的关联关系](model-relationships.md#eager-loading)：

```rust
let latest: Option<Post> = post.fresh().await?;

post.refresh().await?;
```

<a name="deleting-models"></a>
## 删除模型

在模型上调用 `delete` 可以从数据库中移除其对应的行。由于 `delete` 会按值消费模型，Rust 会防止你在删除之后意外继续使用该模型：

```rust
post.delete().await?;
```

如果你已经知道要删除记录的主键（例如批量操作中选中的 ID），请将它们传给 `destroy`。它会在删除前加载每个模型，因此[钩子](#hooks)和[事件](#events)仍会运行，并返回已删除的记录数：

```rust
let deleted = Post::destroy([1, 2, 3]).await?;
```

要在不加载模型的情况下直接在 SQL 中删除匹配的行，请在查询上调用 `delete`。它会返回已删除的行数，并且像[批量更新](#updating-many-rows)一样跳过钩子和事件：

```rust
let deleted = Post::query()
    .filter(Post::votes.eq(0))
    .delete()
    .await?;
```

请注意，在 `#[belongs_to_many]` 关联上调用 `post.tags().delete()` 会删除 `Tag` 行本身；如果只想取消标签与文章的关联，请改用 [`detach`](model-relationships.md#attaching-and-syncing-join-rows)。

模型查询删除也支持 `order_by` 和 `limit`，便于以有界批次清理旧行。例如，下面这条查询会删除最旧的 1,000 篇文章：

```rust
let deleted = Post::query().oldest(Post::created_at).limit(1000).delete().await?;
```

[批量更新](#updating-many-rows)同样支持 `order_by` 和 `limit`。例如，下面这条查询会发布最旧的十篇草稿：

```rust
let drafts = Post::query()
    .filter(Post::published_at.is_null())
    .oldest(Post::created_at)
    .limit(10);

update!(drafts { published_at: laravel::now() }).await?;
```

<a name="serializing-models"></a>
## 序列化模型

由于 `#[model]` 会自动派生 `Serialize`，你可以直接从 JSON 接口返回模型（`Json(post)`），或将其传递给 Inertia 页面（`props! { post }`）和视图（`data! { post }`）。默认情况下，结构体上的每一列都会包含在序列化输出中。

要从序列化响应中隐藏某列（例如内部备注或账单标识符），请使用 `#[serde(skip)]` 注解它（如果模型同时派生了 `Deserialize`，则使用 `#[serde(skip_serializing)]`）：

```rust
use laravel::auth::RememberToken;
use laravel::crypt::Encrypted;
use laravel::hash::PasswordHash;
use laravel::model::model;

#[model]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    #[serde(skip)]
    pub password: PasswordHash,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
    #[serde(skip)]
    pub api_secret: Option<Encrypted<String>>,
    #[serde(skip)]
    pub internal_notes: Option<String>,
}
```

敏感包装类型（`PasswordHash`、`RememberToken` 和 `Encrypted<T>`）刻意不实现 `Serialize`，并且 `#[model]` 会在编译期拒绝未标记 `#[serde(skip)]` 的这类字段，从而防止机密信息意外泄露到前端。

有几类字段无需任何属性即可自动跳过：

- **未加载的关联关系：** `BelongsTo`、`HasOne`、`HasMany` 及其他关联字段除非通过 `with` 预加载，否则不会出现在 JSON 中（同样，诸如 `posts_count` 的关联聚合仅在通过 `with_count` 请求时才会出现）。
- **框架元数据：** `#[model]` 添加的内部字段（例如加载该记录时所使用的数据库连接）始终会被跳过。

标准 Serde 属性同样适用于模型：在列上使用 `#[serde(rename = "...")]`，在结构体上使用 `#[serde(rename_all = "camelCase")]`（会同时重命名列、已加载的关联和关联聚合），或使用 `#[serde(skip_serializing_if = "Option::is_none")]` 省略 `None` 值。仅当你需要将模型从 JSON 反序列化回来（例如将其存入[缓存](cache.md)）时，才在模型上派生 `Deserialize`。

当接口需要与模型不同的 JSON 结构时（例如仅向管理员暴露额外字段，或包含计算属性），请定义一个派生 `Serialize` 的专用响应结构体，并使用 `Json` 返回它：

```rust
use laravel::prelude::*;
use serde::Serialize;

use crate::models::User;

#[derive(Serialize)]
pub struct PublicProfile {
    pub id: i64,
    pub name: String,
}

impl From<User> for PublicProfile {
    fn from(user: User) -> Self {
        Self {
            id: user.id,
            name: user.name,
        }
    }
}

pub async fn show(user: User) -> Json<PublicProfile> {
    Json(user.into())
}
```

<a name="hooks"></a>
## 钩子

某些不变量应当应用于模型的每一次写入（无论写入源自何处），例如保持文章的 slug 与标题同步，或禁止编辑已锁定的文章。模型钩子会在模型写入执行前运行，可以修改待写入的值，或返回错误以中止操作。使用 `#[model(hooks)]` 注解模型并实现 `Hooks`。每个方法都有默认的空实现，因此只需实现你需要的钩子即可：

```rust
use laravel::model::{Changes, Draft, Hooks, model};
use laravel::str::Str;

#[model(hooks)]
pub struct Article {
    pub id: i64,
    pub title: String,
    pub slug: String,
    pub locked: bool,
}

impl Hooks for Article {
    async fn creating(article: &mut Draft<Self>) -> laravel::Result<()> {
        if let Some(slug) = article.get(Article::title).map(|title| title.slug()) {
            article.set(Article::slug, slug);
        }

        Ok(())
    }

    async fn updating(&mut self, changes: &Changes<Self>) -> laravel::Result<()> {
        if changes.has(Article::title) {
            laravel::abort_if(self.locked, 409)?;

            self.slug = self.title.slug();
        }

        Ok(())
    }

    async fn deleting(&self) -> laravel::Result<()> {
        laravel::abort_if(self.locked, 409)
    }
}
```

| 钩子 | 接收参数 | 运行时机 |
| --- | --- | --- |
| `creating` | 包含即将插入列的 `Draft` | 插入之前 |
| `updating` | 包含更改的模型以及 `Changes` | 更新之前。更新还会写入钩子对模型所做的修改 |
| `deleting` | 模型自身 | 删除之前 |

由于在插入前还不存在模型实例，因此 `creating` 接收的是 `Draft` 而非 `&mut Self`。调用 `draft.get(column)` 检查待写入列的值（返回 `Option`），调用 `draft.set(column, value)` 修改它。同时实现 `creating` 和 `updating` 可在记录插入时以及标题每次更改时都保持 `slug` 同步。

<a name="events"></a>
## 事件

在每次单模型写入之后，Laravel 会从 `laravel::model` 分发 `Created<M>`、`Updated<M>` 或 `Deleted<M>` [事件](events.md)。注册监听器以响应模型写入，而无需将副作用耦合到处理函数中——例如每当新用户注册时发送欢迎邮件：

```rust
// src/listeners/send_welcome_email.rs
use laravel::event::{Event, listener};
use laravel::model::Created;

use crate::models::User;

#[listener]
async fn send_welcome_email(event: Event<Created<User>>) -> laravel::Result<()> {
    let user = &event.model;

    // Send the welcome email to user.email...

    Ok(())
}
```

每个模型事件都在 `event.model` 上暴露受影响的记录。在[事务](database.md#transactions)内部，模型事件监听器会等到事务提交后再执行，并在事务回滚时跳过，从而防止为失败的注册发送邮件。若要让监听器改为在事务内部同步运行（使其自身的数据库写入随事务一同回滚），请使用 [`#[listener(at_dispatch)]`](events.md#running-listeners-in-the-transaction) 注解它。

`Updated` 事件还包含 `event.changes`，详细说明了更新期间哪些列发生了变化：

```rust
use laravel::event::{Event, listener};
use laravel::model::Updated;

#[listener]
async fn verify_new_email(event: Event<Updated<User>>) -> laravel::Result<()> {
    if event.changes.has(User::email) {
        let previous: &str = event.changes.old(User::email);

        // Notify the previous address about the change...
    }

    Ok(())
}
```

使用 `changes.new(column)` 检查更新后的值，或遍历 `changes` 获取每个变更列的名称及其旧值与新值（适用于编写审计日志）。

要在队列工作进程上异步处理事件，请将监听器标记为 [`#[listener(queued)]`](events.md#queued-listeners)。Laravel 仅序列化模型的主键，并在任务运行时重新加载记录。在队列监听器中，`changes` 仅跟踪发生变化的列名而不包含其值，因此请使用 `changes.has(column)` 或 `changes.columns()` 进行检查。队列监听器无法订阅 `Deleted`，因为该记录在数据库中已不再存在。[队列任务](queues.md#models-in-jobs)使用相同的基于主键的查找方式来序列化和重新加载模型。

<a name="muting-events"></a>
### 静默事件

要在不分发模型事件的情况下执行写入（例如在不应发送邮件的数据填充器中），请在创建或更新后链式调用 `quietly()`，或调用 `delete_quietly()`：

```rust
create!(Post { title: "Hello", user: &user }).quietly().await?;
update!(post { views += 1 }).quietly().await?;
post.delete_quietly().await?;
```

要在多个操作中静默模型事件，请将异步块包装在 `model::without_events` 中。模型钩子在该块内仍会执行，因此诸如 slug 之类的派生字段依然会被填充：

```rust
use laravel::model::{self, create};

model::without_events(async {
    create!(User { name: "Taylor", email: "taylor@laravel.com", password: "secret" }).await?;
    create!(User { name: "Abigail", email: "abigail@laravel.com", password: "secret" }).await?;

    Ok::<_, laravel::Error>(())
})
.await?;
```

<a name="which-writes-run-hooks-and-events"></a>
### 哪些写入会触发钩子和事件

钩子和事件仅针对操作模型实例的写入运行。批量查询写入、`insert` 和 `upsert` 直接在 SQL 中修改行而不水合模型，因此它们会同时跳过这两者：

| 写入方式 | 钩子 | 事件 |
| --- | --- | --- |
| `create!`、`create`、列表、关联模型以及通过关联创建 | 每行触发 `creating` | 每行触发 `Created` |
| `first_or_create` 与 `update_or_create` | 插入时触发 `creating`，更新时触发 `updating` | 插入时触发 `Created`，更新时触发 `Updated` |
| `update!`、`update`、`increment` 与 `decrement` | `updating` | `Updated` |
| `delete` 与 `destroy` | `deleting` | 每个模型触发 `Deleted` |
| `insert`、`upsert`、`update_values` 以及查询上的 `update!`、`update` 和 `delete` | 无 | 无 |

<a name="testing"></a>
## 测试

在测试中，使用[工厂](factories.md)填充记录、执行路由，并使用[数据库断言](testing.md#database-assertions)验证数据库状态。启用 [`refresh_database`](testing.md#refreshing-the-database)，使每个测试都在干净的已迁移架构上运行：

```rust
// tests/posts.rs
use laravel::testing::prelude::*;

use app::models::{Post, User};

#[laravel::test]
async fn users_can_delete_their_posts(app: Application) -> laravel::Result<()> {
    let user = User::factory().create().await?;
    let post = Post::factory().for_(Post::user, &user).create().await?;

    app.delete(&format!("/posts/{}", post.id)).acting_as(&user).await.assert_redirect();

    app.assert_model_missing(&post).await;

    Ok(())
}
```

由于自增序列在各个测试之间会持续递增，请针对你所创建模型返回的主键进行断言，而不要使用硬编码的 ID（如 `1`）。

要了解更多关于数据库断言、刷新和填充测试数据库以及测试模型事件的内容，请参阅[测试指南的数据库测试章节](testing.md#testing-the-database)。
