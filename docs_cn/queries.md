# 数据库：查询构造器

- [简介](#introduction)
- [运行查询](#running-queries)
    - [检索数据行](#retrieving-rows)
    - [聚合函数](#aggregates)
    - [分块与流式读取](#chunking-and-streaming)
- [Select 语句](#select-statements)
- [查询条件](#conditions)
    - [比较列与值](#comparing-columns-and-values)
    - [组合条件](#combining-conditions)
    - [列表与范围](#lists-and-ranges)
    - [子查询与 Exists](#subqueries-and-exists)
    - [JSON 列](#json-columns)
    - [日期条件](#dates)
    - [全文检索](#full-text-search)
    - [向量相似度搜索](#vector-similarity)
- [排序、分组、Limit 与 Offset](#ordering-grouping-limit-and-offset)
- [条件子句](#conditional-clauses)
- [Join 连接](#joins)
- [Union 联合查询](#unions)
- [原生表达式](#raw-expressions)
- [插入（Inserts）](#inserts)
    - [更新或插入（Upserts）](#upserts)
- [更新（Updates）](#updates)
- [删除（Deletes）](#deletes)
- [连接与事务](#connections-and-transactions)
    - [悲观锁](#pessimistic-locking)
- [调试](#debugging)

<a name="introduction"></a>
## 简介

绝大多数数据库交互都归结为读写数据行：列出最新文章、统计订单数量，或者归档不活跃记录。查询构造器（Query Builder）让你能够在 Rust 中以流畅的链式语法构建这些查询，并将结果解码为强类型结构体。

Laravel 会根据当前激活的数据库驱动生成对应的 SQL，将所有值安全绑定为参数，并使用与[原生查询](database.md#raw-queries)相同的连接、只读副本和事务在 PostgreSQL、MySQL、MariaDB 和 SQLite 上执行。由于[模型](models.md)正是基于查询构造器构建的，本页介绍的读取、更新和删除操作同样适用于模型查询。

使用 `db::table` 即可开启针对某张表的查询。它会返回一个流畅的查询构造器，你可以先链式添加各种约束条件，最后调用 `get` 获取结果。例如，下面这个处理器列出了最近活跃的十位用户：

```rust
use laravel::db::{self, col};
use laravel::prelude::*;
use serde::Serialize;

#[derive(db::FromRow, Serialize)]
struct User {
    id: i64,
    name: String,
    email: String,
}

pub async fn index() -> laravel::Result<Json<Vec<User>>> {
    let users: Vec<User> = db::table("users")
        .filter(col("active").eq(true) & col("votes").gt(100))
        .order_by(col("created_at").desc())
        .limit(10)
        .get()
        .await?;

    Ok(Json(users))
}
```

查询构造器是一个普通的 Rust 值——你可以保存它、从函数返回它，也可以克隆它。在 await `get`、`count` 或 `update` 等终端方法之前，不会有任何请求发往数据库；且执行查询只会借用构造器，因此同一个查询可以先统计总数，然后再拉取数据行：

```rust
let active = db::table("users").filter(col("active").eq(true));

let total = active.count().await?;
let users: Vec<User> = active.order_by("id").limit(20).get().await?;
```

<a name="running-queries"></a>
## 运行查询

<a name="retrieving-rows"></a>
### 检索数据行

`get` 使用 [`db::FromRow`](database.md#mapping-rows-to-structs) 映射每一行，因此查询会返回结构体列表，或者在只选择单列时返回单值列表：

| 方法 | 返回值 |
| --- | --- |
| `get::<T>()` | 所有匹配行，类型为 `Vec<T>` |
| `first::<T>()` | 第一行，或 `None` |
| `find::<T>(id)` | `id` 列等于 `id` 的行，或 `None` |
| `sole::<T>()` | 唯一匹配的行。无匹配时返回 `404`，匹配多行时返回 `500` |
| `value::<T>(column)` | 第一行的指定列值，或 `None` |
| `pluck::<T>(column)` | 所有行的指定列值，类型为 `Vec<T>` |
| `exists()` | 是否存在任意匹配行 |

通过类型注解或 turbofish 语法指定行类型，例如 `first::<User>()`：

```rust
let user: Option<User> = db::table("users").find(42).await?;

let email: Option<String> = db::table("users")
    .filter(col("name").eq("Taylor"))
    .value("email")
    .await?;

let titles: Vec<String> = db::table("posts")
    .filter(col("featured").eq(true))
    .pluck("title")
    .await?;
```

若要将缺失行直接转换为 `404` 响应，可以使用 prelude 中的 `or_abort`：

```rust
pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<User>> {
    let user: User = db::table("users").find(id).await?.or_abort(404)?;

    Ok(Json(user))
}
```

你还可以将行解码为元组，按顺序对应所选列。例如，查询两列作为键值对并收集到 `HashMap` 中：

```rust
use std::collections::HashMap;

let titles: HashMap<String, String> = db::table("roles")
    .select(["name", "title"])
    .get::<(String, String)>()
    .await?
    .into_iter()
    .collect();
```

<a name="aggregates"></a>
### 聚合函数

`count` 返回 `u64`，`avg` 返回 `Option<f64>`。`min`、`max` 和 `sum` 对列的解码类型保持泛型，返回 `Option<T>`（适用于任何实现了 [`db::Decode`](database.md#mapping-rows-to-structs) 的类型），无匹配行时返回 `None`：

```rust
use laravel::numeric::Decimal;

let users: u64 = db::table("users").count().await?;

let highest: Option<i64> = db::table("users").max("votes").await?;

let revenue: Option<Decimal> = db::table("orders")
    .filter(col("status").eq("paid"))
    .sum("total")
    .await?;

let rating: Option<f64> = db::table("reviews").avg("stars").await?;
```

整数列的 `sum` 可解码为 `i64` 或 `Decimal`，小数列的 `sum` 解码为 `Decimal`。若要统计不重复值的数量，请选择 `col("user_id").count_distinct()`。

<a name="chunking-and-streaming"></a>
### 分块与流式读取

当需要处理成千上万条记录时，不应一次性将它们全部加载到内存中。`chunk_by_id` 返回按整型主键排序的分页流，每一页都从上一页最后一个键值之后开始读取，因此你可以在循环中安全地更新或删除刚刚读到的行：

```rust
use laravel::db::{self, col, values};
use laravel::stream::TryStreamExt;

let mut pages = db::table("users")
    .filter(col("active").eq(false))
    .chunk_by_id::<User>(100, "id");

while let Some(users) = pages.try_next().await? {
    let ids: Vec<i64> = users.iter().map(|user| user.id).collect();

    db::table("users")
        .filter(col("id").is_in(&ids))
        .update(values! { archived: true })
        .await?;
}
```

查询必须包含该键列。若要按主键从大到小逆序迭代，请传入 `col("id").desc()` 代替 `"id"`。`lazy_by_id` 接收相同的参数，每次只产出单行数据，但底层仍按页分批查询：

```rust
let mut newest_first = db::table("users").lazy_by_id::<User>(500, col("id").desc());

while let Some(user) = newest_first.try_next().await? {
    println!("{}: {}", user.id, user.name);
}
```

`chunk(size)` 则改用 `limit` 和 `offset` 分页，因此查询必须包含 `order_by`；请仅在循环体不会改变匹配行集合时使用它。`cursor` 会流式读取单次查询的所有行，并在流结束前一直占用数据库连接。

<a name="select-statements"></a>
## Select 语句

你并非总是需要查询表中的所有列。使用 `select` 指定所需列（支持可选的 `as` 别名），使用 `add_select` 向现有 select 子句追加更多列，使用 `distinct` 返回去重后的行：

```rust
let users = db::table("users")
    .select(["id", "users.name as author"])
    .add_select(["email"])
    .distinct();
```

数组要求所有元素类型一致。如果需要混合列名字符串和表达式，请传入元组：

```rust
let totals = db::table("orders")
    .select(("user_id", col("total").sum().alias("lifetime_total")))
    .group_by(["user_id"]);
```

> [!WARNING]
> 尽管 Laravel 会为每个表名和列名加上引号以防止 SQL 注入，但直接将不可信的请求输入作为列名传入，仍可能暴露用户无权读取或排序的列。在将用户提供的列名传给查询前，务必对照显式白名单进行校验。

<a name="conditions"></a>
## 查询条件

<a name="comparing-columns-and-values"></a>
### 比较列与值

`filter` 用于将查询限制为满足条件的行。使用 `col` 配合比较方法构建条件：

```rust
db::table("users").filter(col("votes").ge(100));
```

| 方法 | SQL |
| --- | --- |
| `eq`, `ne` | `=`, `<>` |
| `lt`, `le`, `gt`, `ge` | `<`, `<=`, `>`, `>=` |
| `like` | `like`，在 PostgreSQL 上为 `ilike` |
| `starts_with`, `ends_with`, `contains` | 自动转义 `%` 和 `_` 的 `like` |
| `like_case_sensitive` | `like`，在 SQLite 上为 `glob` |
| `is_in`, `is_not_in` | `in (...)`, `not in (...)` |
| `is_null`, `is_not_null` | `is null`, `is not null` |
| `between` | `between ... and ...` |

比较方法的参数默认被视为值，因此传入字符串会被绑定为参数。若要比较两个列，请将另一个列名也用 `col` 包裹：

```rust
db::table("posts").filter(col("updated_at").gt(col("created_at")));
```

`like` 按各数据库默认设置忽略大小写进行模式匹配。若要针对用户输入进行字面量前缀、后缀或子串匹配，请使用 `starts_with`、`ends_with` 或 `contains`，它们会自动转义 `%`、`_` 和 `\`。

当大小写敏感很重要时（例如优惠码），请使用 `like_case_sensitive`。无论列的排序规则（Collation）如何，它都能在所有数据库上区分 `SUMMER25` 和 `summer25`：

```rust
db::table("coupons").filter(col("code").like_case_sensitive("SUMMER%"));
```

在 SQLite 上，它的模式参数必须是一个值（如字符串），而不能是另一列。

`is_null` 和 `is_not_null` 用于检查 `NULL` 和 `NOT NULL`。与 `None`（例如 `Option` 字段）比较同样会生成 `is null`：

```rust
db::table("users").filter(col("email_verified_at").is_not_null());
```

在 SQL 中，`col("team_id").ne(2)` 会漏掉 `team_id` 为 `NULL` 的行。如果希望包含这些行，请使用 `is_distinct_from`，它会将 `NULL` 视为一个独立的值进行比较：

```rust
let team_id: Option<i64> = Some(2);

db::table("users").filter(col("team_id").is_distinct_from(team_id));
```

对于没有专属方法的数据库特定或自定义运算符（例如 PostgreSQL 的正则运算符 `~*`），可以向 `filter` 传入 [`db::raw!`](#raw-expressions) 条件：

```rust
db::table("users").filter(db::raw!("email ~* {pattern}"));
```

<a name="combining-conditions"></a>
### 组合条件

使用 `&` 表示 `and`，`|` 表示 `or`，`!` 表示 `not`。运算符优先级与 SQL 一致，因此 `a & b | c` 等价于 `(a and b) or c`，你也可以用圆括号显式分组：

```rust
use laravel::time::Timestamp;

let since: Timestamp = "2026-10-01T00:00:00Z".parse()?;

let posts = db::table("posts")
    .filter(col("published").eq(true))
    .filter(
        col("status").eq("featured")
            | (col("votes").ge(50) & col("created_at").gt(since)),
    );
```

```sql
select * from "posts"
where "published" = $1
  and ("status" = $2 or ("votes" >= $3 and "created_at" > $4))
```

多次调用 `filter` 会以 `and` 连接，且每次调用在生成的 SQL 中都会被包裹在各自的括号内。正因为这种隔离机制，某次 `filter` 中的 `or`（`|`）绝不会绕过其他 `filter` 添加的约束条件。

条件本身也是一个值，因此可以命名、传给函数或在循环中动态构建。`db::any` 和 `db::all` 可用于组合条件列表，且 `filter` 会自动跳过 `None` 值，非常适合构建带可选过滤项的搜索表单：

```rust
use laravel::db::{self, Condition, col};
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct UserSearch {
    role: Option<String>,
    name: Option<String>,
    email: Option<String>,
}

pub async fn index(search: Valid<UserSearch>) -> laravel::Result<Json<Vec<User>>> {
    let terms: Vec<Condition> = [
        search.name.as_deref().map(|name| col("name").contains(name)),
        search.email.as_deref().map(|email| col("email").contains(email)),
    ]
    .into_iter()
    .flatten()
    .collect();

    let users = db::table("users")
        .filter(search.role.as_deref().map(|role| col("role").eq(role)))
        .when(!terms.is_empty(), |query| query.filter(db::any(terms)))
        .get()
        .await?;

    Ok(Json(users))
}
```

上述处理器在过滤前先检查了列表是否为空，因为空列表传给 `db::any` 会不匹配任何行，而空搜索表单通常应该展示所有用户。空列表传给 `db::all` 则匹配所有行。

<a name="lists-and-ranges"></a>
### 列表与范围

`is_in` 和 `is_not_in` 接收数组、`Vec`、切片或它们的引用。空列表传给 `is_in` 不匹配任何行，传给 `is_not_in` 则匹配所有行：

```rust
let ids = vec![3, 7, 42];

db::table("users").filter(col("id").is_in(&ids));
db::table("posts").filter(col("status").is_not_in(["draft", "archived"]));
```

`between` 接收闭区间范围，边界既可以是值也可以是列：

```rust
db::table("users").filter(col("votes").between(1, 100));
db::table("patients").filter(col("weight").between(col("min_weight"), col("max_weight")));
```

<a name="subqueries-and-exists"></a>
### 子查询与 Exists

你可以直接将另一个查询传给 `is_in` 来按子查询结果过滤，或在任何期望值的位置传入标量子查询：

```rust
let user_id = 42;

let following = db::table("follows")
    .select(["followed_id"])
    .filter(col("follower_id").eq(user_id));

let feed = db::table("posts").filter(col("user_id").is_in(following));

let largest = db::table("orders").select([col("total").max()]);

let biggest_orders = db::table("orders").filter(col("total").eq(largest));
```

若要将子查询或普通值放在比较表达式的左侧，请用 `db::expr` 包裹。例如，下面这个查询找出所有套餐名称为 `"Pro"` 的用户：

```rust
let plan = db::table("plans")
    .select(["name"])
    .filter(col("plans.id").eq(col("users.plan_id")));

let pro_users = db::table("users").filter(db::expr(plan).eq("Pro"));
```

若要将子查询的值作为列查出，请用 `alias` 为其命名。例如，下面这个查询查出每个用户的名字以及他们的文章总数（别名为 `posts_count`）：

```rust
let posts = db::table("posts")
    .select([col("*").count()])
    .filter(col("posts.user_id").eq(col("users.id")));

let users = db::table("users").select(("name", posts.alias("posts_count")));
```

如果希望保留表的所有列并追加子查询作为额外列，请将子查询传给 `add_select`：

```rust
let users = db::table("users").add_select([posts.alias("posts_count")]);
```

若要按子查询的值排序，请在 `order_by` 中对子查询调用 `asc` 或 `desc`。例如，按用户最近一次登录时间从新到旧排序：

```rust
let last_login = db::table("logins")
    .select([col("created_at").max()])
    .filter(col("logins.user_id").eq(col("users.id")));

let users = db::table("users").order_by(last_login.desc());
```

`db::exists` 匹配子查询至少返回一行的记录，且内部可以通过 `col` 引用外层查询的列。例如，查询至少下过一笔订单的所有用户：

```rust
let customers = db::table("users")
    .filter(db::exists(db::table("orders").filter(col("orders.user_id").eq(col("users.id")))));
```

<a name="json-columns"></a>
### JSON 列

在列名中使用 `->` 访问 JSON 列内部字段，使用 `[n]` 访问数组元素：

```rust
db::table("users").filter(col("options->language").eq("en"));
db::table("users").filter(col("options->languages[0]").eq("en"));
db::table("users").filter(col("options->notifications->mentions").eq(true));
```

请使用与 JSON 文档中实际存储类型一致的类型进行比较：JSON 数字用数字类型比较，JSON 字符串用字符串比较。在 SQLite 上，`col("options->size").eq("3")` 无法匹配 `{"size": 3}`。

你还可以使用 `json_contains`、`json_has_key` 和 `json_length` 查询 JSON 数组和对象键。与其他条件一样，`json_contains` 和 `json_has_key` 也可以用 `!` 取反：

```rust
db::table("users").filter(col("options->languages").json_contains("en"));
db::table("users").filter(col("options->languages").json_contains(["en", "de"]));
db::table("users").filter(!col("options->theme").json_has_key());
db::table("users").filter(col("options->languages").json_length().gt(1));
```

在 PostgreSQL、MySQL 和 MariaDB 上，`json_contains` 还支持匹配部分 JSON 对象，如 `col("options").json_contains(json!({ "theme": "dark" }))`。SQLite 仅支持单值和值数组，传入 JSON 对象会返回错误。

被 `select` 选中的 JSON 路径在持有文本时会解码为 `String`。PostgreSQL、MySQL 和 MariaDB 会将提取出的 JSON 数字和布尔值作为文本返回，而 SQLite 会将它们作为数字返回（布尔值为 `1` 或 `0`），因此对于非文本 JSON 值，建议在条件中直接比较，而不是直接 select 出来。

<a name="dates"></a>
### 日期条件

可以使用 `date`、`time`、`year`、`month` 或 `day` 提取日期或时间戳列的某个部分，用于过滤或查询：

```rust
use laravel::time::civil::Date;

let halloween: Date = "2026-10-31".parse()?;

db::table("orders").filter(col("created_at").date().eq(halloween));
db::table("orders").filter(col("created_at").year().eq(2026));
```

许多日期条件用于和当前时间比较，例如筛选已逾期的发票或今日下单的订单。`is_past` 和 `is_future` 将列与 `laravel::now()` 比较；`is_today`、`is_before_today` 和 `is_after_today` 则将列的日期部分与今日日期比较：

```rust
db::table("invoices").filter(col("due_at").is_past() & col("paid_at").is_null());
db::table("orders").filter(col("created_at").is_today());
db::table("events").filter(col("starts_at").is_after_today());
```

使用 `!` 对条件取反即可包含当前边界：`!col("starts_at").is_future()` 匹配现在或更早开始的活动，`!col("due_at").is_before_today()` 匹配今天或以后到期的发票。即使条件取反，日期列为 `NULL` 的行也始终会被排除。

这些辅助方法在构建条件时基于 Laravel 的 UTC 时钟求值。如果需要按特定用户的本地时区查询“今天”，请改为查询该用户当天的起止时间范围：

```rust
use laravel::time::{Dates, ToSpan};

let start = laravel::now().in_tz("America/Chicago")?.start_of_day()?;
let end = start.plus(1.day());

db::table("orders").filter(col("created_at").ge(&start) & col("created_at").lt(&end));
```

<a name="full-text-search"></a>
### 全文检索

`like` 条件在大文本列上性能较差且无法按相关性排序。对于文章搜索框，请改用全文检索。`db::search(columns, terms)` 会匹配指定列中以完整词项（而非精确子串）包含搜索词的行，支持 PostgreSQL、MySQL 和 MariaDB。按搜索条件过滤并不会自动排序，因此如果希望最相关的结果排在前面，请将同一个搜索对象也传给 `order_by`：

```rust
let search = db::search(["title", "body"], "query builder");

let articles = db::table("articles").filter(search.clone()).order_by(search).limit(10);
```

被搜索的列上必须建有覆盖完全相同列组合的全文索引。请在迁移中使用 [`table.full_text`](schema.md#creating-indexes) 创建，如 `table.full_text(["title", "body"])`。

你可以通过在 `db::search` 上链式调用以下方法，自定义数据库解析搜索词的方式：

```rust
let search = db::search(["title", "body"], "\"query builder\" -legacy")
    .language("english")
    .websearch();

let articles = db::table("articles")
    .select(("title", search.relevance().alias("score")))
    .filter(search.clone())
    .order_by(search)
    .limit(10);
```

| 方法 | 支持数据库 | 说明 |
| --- | --- | --- |
| `websearch()` | PostgreSQL | 搜索引擎语法：引号表示短语，`or` 表示或，`-` 表示排除词 |
| `phrase()` | PostgreSQL | 按顺序相邻匹配各个词 |
| `language(name)` | PostgreSQL | 设置文本搜索分词配置（默认为 `english`） |
| `boolean()` | MySQL, MariaDB | 布尔模式：`+` 表示必须包含，`-` 表示排除，`*` 表示前缀匹配 |
| `expanded()` | MySQL, MariaDB | 使用最佳匹配中的词汇扩展搜索 |
| `relevance()` | PostgreSQL, MySQL, MariaDB | 返回相关性得分表达式，可用于 `select` |

如果在不支持的数据库上调用了专属方法，运行时会报错。PostgreSQL 会做词干提取（Stemming），因此搜索 `"running"` 能找到 `"run"`；MySQL 不会做词干提取，需要使用 `boolean()` 搜索 `run*` 来匹配词首。

> [!WARNING]
> MySQL 的 `boolean()` 模式遇到 `taylor@example.com` 或 `C++` 等常见输入时会报语法错误。请仅对应用自身构造的查询词使用它；对于来自搜索框的用户输入，在 MySQL 上请使用默认模式，在 PostgreSQL 上请使用 `websearch()`。

<a name="vector-similarity"></a>
### 向量相似度搜索

向量搜索按语义相似度而非精确词汇匹配来查找记录。为每行存储一个向量嵌入（Embedding，例如由 AI 模型生成），然后查询与目标向量最接近的行。向量查询支持安装了 [pgvector](https://github.com/pgvector/pgvector) 扩展的 PostgreSQL 以及 MariaDB 11.7 及以上版本。

存储向量时，用 `db::vector` 包裹它：

```rust
use laravel::db::{self, values};

// AI 服务商为文档文本返回的向量嵌入...
let embedding: Vec<f32> = vec![0.12, -0.53, 0.88];

db::table("documents")
    .insert(values! { title: "Napa Valley wineries", embedding: db::vector(&embedding) })
    .await?;
```

`similar_to(column, embedding, min_similarity)` 会过滤出与目标向量相似度不低于 `min_similarity` 的行，并按最接近的优先排序。余弦相似度范围为 -1 到 1：方向相同的向量得分为 1，正交向量为 0，方向相反为 -1：

```rust
#[derive(db::FromRow)]
pub struct Document {
    id: i64,
    title: String,
}

let documents: Vec<Document> = db::table("documents")
    .similar_to("embedding", &embedding, 0.4)
    .limit(10)
    .get()
    .await?;
```

用于搜索的向量维度必须与表列定义的维度一致。如需更精细的控制，可以使用 `col("embedding").cosine_distance(&embedding)` 表达式进行 select、过滤或排序。要读回已存储的向量，请解码为 `db::Vector`，它可以原样传回给 `similar_to`。

<a name="ordering-grouping-limit-and-offset"></a>
## 排序、分组、Limit 与 Offset

`order_by` 方法按指定列对查询结果排序。直接传入列名按升序排列，或传入带 `.asc()` / `.desc()` 的 `col` 表达式指定排序方向。你可以链式调用多个 `order_by` 按多列排序：

```rust
db::table("users").order_by(col("created_at").desc()).order_by("name");
```

`latest` 和 `oldest` 按日期列从新到旧或从旧到新排序，适合绝大多数动态列表和日志：

```rust
db::table("logins").latest("created_at").limit(10);
```

与 `order_by` 一样，`latest` 和 `oldest` 也支持列表达式和原生 SQL。例如，按帖子最近一条回复时间排序，没有回复时回退到 `created_at`：

```rust
db::table("threads").latest(db::raw!("coalesce(last_reply_at, created_at)"));
```

若要按自定义值列表的顺序排序（例如按客服团队处理工单的优先级顺序），请使用 `in_order_of`。不在列表中的值会排在最后。列表值可以是字符串、数字或派生了 `Enum` 的枚举：

```rust
db::table("tickets").in_order_of("status", ["escalated", "open", "pending"]).order_by("id");
```

使用 `db::random()` 可以对结果进行随机排序：

```rust
let quote: Option<String> = db::table("quotes").order_by(db::random()).value("body").await?;
```

若要清除查询上已有的 `order_by` 子句（并可选地应用新的排序），请调用 `unordered`：

```rust
let query = db::table("users").order_by("name");

let unordered_users: Vec<User> = query.clone().unordered().get().await?;
let reordered_users: Vec<User> = query.unordered().order_by("email").get().await?;
```

`group_by` 和 `having` 用于对查询结果分组并过滤分组。由于 PostgreSQL 不允许在 `HAVING` 子句中引用列别名，请在 `having` 中重复编写聚合表达式，而不要引用其别名：

```rust
let busy_days = db::table("orders")
    .select((col("created_at").date().alias("day"), col("*").count().alias("orders")))
    .group_by([col("created_at").date()])
    .having(col("*").count().gt(100));
```

使用 `limit` 和 `offset` 限制返回行数或跳过指定行数。`for_page(page, per_page)` 使用从 1 开始的页码一次性设置这两者：

```rust
db::table("users").order_by("id").for_page(3, 15); // limit 15 offset 30
```

若要自动从请求中读取当前页码并生成分页链接，请改用 `paginate`，详见[分页指南](pagination.md)。

<a name="conditional-clauses"></a>
## 条件子句

有时你希望仅在满足特定条件时才应用查询子句（例如根据请求中的可选参数过滤）。使用 `when` 在布尔值为真时应用子句，使用 `when_some` 在 `Option` 有值时应用子句：

```rust
let only_verified = true;
let per_page: Option<u64> = Some(25);

let users = db::table("users")
    .when(only_verified, |query| query.filter(!col("email_verified_at").is_null()))
    .when_some(per_page, |query, per_page| query.limit(per_page));
```

当多个查询共享相同的约束条件时，可以将其提取为接收并返回 `db::Builder` 的辅助函数：

```rust
use laravel::db::{self, col};

fn published(query: db::Builder) -> db::Builder {
    query.filter(col("published").eq(true) & !col("published_at").is_null())
}

let posts = published(db::table("posts")).latest("published_at").limit(10);
let count = published(db::table("posts")).filter(col("user_id").eq(42)).count().await?;
```

<a name="joins"></a>
## Join 连接

使用 `join`、`left_join` 和 `right_join` 关联其他表。每个方法接收表名（可带别名）以及与 `filter` 语法完全相同的连接条件。例如，将订单与用户及已批准的退款关联：

```rust
let lines = db::table("orders as o")
    .join("users as u", col("u.id").eq(col("o.user_id")))
    .left_join(
        "refunds as r",
        col("r.order_id").eq(col("o.id")) & col("r.status").eq("approved"),
    )
    .select(["o.id", "u.email", "r.amount as refunded"]);
```

若要执行无连接条件的笛卡尔积，请使用 `cross_join`：

```rust
let variants = db::table("sizes").cross_join("colors");
```

你也可以通过 `db::sub` 为子查询指定别名来进行连接。例如，将每位用户与其最近一篇文章的发布时间连接起来：

```rust
let latest = db::table("posts")
    .select(("user_id", col("created_at").max().alias("last_posted_at")))
    .group_by(["user_id"]);

let authors = db::table("users")
    .join(db::sub(latest, "latest"), col("latest.user_id").eq(col("users.id")))
    .select(["users.name", "latest.last_posted_at"]);
```

你还可以将 `db::sub` 直接传给 `db::table`，从派生表中进行查询。

<a name="unions"></a>
## Union 联合查询

使用 `db::union`（去重）或 `db::union_all`（保留所有行）合并两个或多个查询的结果。链式添加到联合查询上的 `order_by`、`limit` 或 `filter` 等子句会作用于合并后的结果集：

```rust
use laravel::db::{self, col};

let no_first_name = db::table("users").filter(col("first_name").is_null());
let no_last_name = db::table("users").filter(col("last_name").is_null());

let users = db::union([no_first_name, no_last_name]).order_by("id");
```

联合中的每个子查询也可以定义各自的排序和限制。例如，同时返回金额最大的三笔订单和最小的三笔订单：

```rust
let largest = db::table("orders").order_by(col("total").desc()).limit(3);
let smallest = db::table("orders").order_by("total").limit(3);

let extremes = db::union_all([largest, smallest]);
```

参与联合的各个查询必须选择相同数量的列。当合并模型查询时（如 `db::union([Post::query().filter(..), Post::query().filter(..)])`），联合查询会直接返回模型列表。

<a name="raw-expressions"></a>
## 原生表达式

有时你需要编写查询构造器未直接建模的 SQL 表达式，例如窗口函数或自定义算术。使用 `db::raw!` 嵌入原生 SQL，并像 [`db::query!`](database.md#captured-bindings) 一样通过 `{name}` 安全绑定 Rust 变量（或通过 `{...name}` 展开列表）。你可以在任何期望条件、值、查询列、排序或表的地方传入原生表达式：

```rust
let (multiplier, minimum) = (1.5, 1000);
let seasons = [2025, 2026];

let ranked = db::table("players")
    .select(["name"])
    .add_select([db::raw!("rank() over (order by score desc)").alias("position")])
    .filter(db::raw!("score * {multiplier} > {minimum}"))
    .filter(db::raw!("season in ({...seasons})"))
    .order_by(db::raw!("score * {multiplier}").desc());
```

原生排序默认按升序排列，因此请在 `db::raw!` 上链式调用 `.desc()`，而不要把 `DESC` 写在 SQL 字符串内部。

你可以用 `&`、`|` 和 `!` 将 `db::raw!` 条件与其他条件自由组合。例如，查询非草稿的热门文章：

```rust
let views = 1000;

let popular = db::table("posts").filter(db::raw!("views > {views}") & col("draft").eq(false));
```

如果确实需要在运行时动态拼接原生 SQL，请在确认其中不含不可信用户输入后用 `AssertSqlSafe` 包裹字符串，Laravel 会原样嵌入该字符串而不进行参数绑定：

```rust
use laravel::db::sqlx::AssertSqlSafe;

let latest = true;
let function = if latest { "max" } else { "min" };

db::table("posts").select([
    db::raw!(AssertSqlSafe(format!("{function}(created_at)"))).alias("at"),
]);
```

<a name="inserts"></a>
## 插入（Inserts）

下面介绍的写入方法通过 `db::table` 直接操作数据库表。如果你正在使用模型，请改用 [`create!`、`insert` 和 `upsert`](models.md#creating-models)，让 Laravel 自动校验列名并管理时间戳。

结合 `db::values!` 宏调用 `insert` 向表中插入新行，按 `column: value` 键值对写出每一列；如果列名不是合法的 Rust 标识符，请用引号括起键名：

```rust
use laravel::db::{self, values};

db::table("users")
    .insert(values! {
        name: "Taylor",
        email: "taylor@example.com",
        votes: 0,
    })
    .await?;
```

若要在单条语句中插入多行，请传入由相同列组成的 `values!` 数组或 `Vec`，`insert` 会返回插入的行数：

```rust
db::table("users")
    .insert([
        values! { name: "Taylor", votes: 0 },
        values! { name: "Abigail", votes: 3 },
    ])
    .await?;
```

当行数据来自 `Vec` 等动态集合时，将每项映射为 `values!` 并收集到 `Vec` 中：

```rust
let emails = vec!["taylor@example.com", "abigail@example.com", "jess@example.com"];

let rows: Vec<_> = emails
    .iter()
    .map(|email| values! { email: *email, subscribed: true })
    .collect();

db::table("subscribers").insert(rows).await?;
```

由于每个值都会作为绑定参数发送，超大批量插入可能会触及数据库的参数数量上限（PostgreSQL 和 MySQL 为 65,535，SQLite 为 32,766）。对于大批量导入，请分块迭代（如 `emails.chunks(1_000)`）并分批执行 `insert`。

如果表带有自增 ID，可以使用 `insert_get_id` 在插入行的同时立即取回生成的主键，第二个参数传入主键列名（在 MySQL 上必须是表的自增列）：

```rust
let id = db::table("users").insert_get_id(values! { name: "Taylor" }, "id").await?;
```

若要跳过会违反唯一约束的行，请使用 `insert_or_ignore`：

```rust
db::table("users")
    .insert_or_ignore([
        values! { id: 1, email: "taylor@example.com" },
        values! { id: 2, email: "abigail@example.com" },
    ])
    .await?;
```

> [!WARNING]
> `insert_or_ignore` 可能会一并抑制除主键冲突之外的其他错误。例如，MySQL 可能会将无效值替换为默认值并强行插入。当无效输入必须导致写入失败时，请使用 `insert`。

若要直接从另一个查询的结果插入行，请使用 `insert_using`。目标列名将按顺序与子查询选中的列一一对应填充：

```rust
let inactive = db::table("users").select(["id", "email"]).filter(col("active").eq(false));

db::table("archived_users").insert_using(["user_id", "email"], inactive).await?;
```

<a name="upserts"></a>
### 更新或插入（Upserts）

`upsert` 方法会插入尚不存在的行，并更新已存在的匹配行。第一个参数提供要插入的行，第二个参数列出用于识别已有记录的唯一列，第三个参数列出找到匹配行时需要更新的列：

```rust
db::table("flights")
    .upsert(
        [
            values! { departure: "Oakland", destination: "San Diego", price: 99 },
            values! { departure: "Chicago", destination: "New York", price: 150 },
        ],
        ["departure", "destination"],
        ["price"],
    )
    .await?;
```

在 PostgreSQL 和 SQLite 上，用于识别的列必须建有唯一索引；MySQL 和 MariaDB 则会忽略该列表，自动使用表上的所有主键或唯一索引来检测冲突。

如果需要基于现有行的值计算更新后的值，而不是直接覆盖，请将 `values!` 作为第三个参数传入，并使用 `db::excluded(column)` 引用传入的新值。同时请用表名限定现有列名，以便 PostgreSQL 区分现有值与传入值。例如，当路径已存在时累加页面浏览量：

```rust
db::table("page_views")
    .upsert(
        values! { path: "/", views: 1 },
        ["path"],
        values! { views: col("page_views.views") + db::excluded("views") },
    )
    .await?;
```

<a name="updates"></a>
## 更新（Updates）

使用 `update` 配合 `db::values!` 修改满足查询条件的行。它返回受影响的行数，每个值既可以是字面量，也可以是列表达式：

```rust
db::table("users")
    .filter(col("id").eq(1))
    .update(values! { votes: col("votes") + 1, name: "Taylor" })
    .await?;
```

对于计数器或余额等数值列，查询构造器提供了 `increment` 和 `decrement` 快捷方法：

```rust
db::table("users").filter(col("id").eq(1)).increment("votes", 5).await?;
```

若要仅更新 JSON 列中的某个字段而不覆盖整个文档，请在列键中使用 `->` 语法（路径上的父键必须已经存在）：

```rust
db::table("users").filter(col("id").eq(1)).update(values! { "options->theme": "dark" }).await?;
```

如果希望更新已有记录并在不存在时插入，请使用 `update_or_insert`。第一个 `values!` 参数用于查找现有行，第二个参数提供要更新或插入的值：

```rust
db::table("users")
    .update_or_insert(
        values! { email: "taylor@example.com" },
        values! { name: "Taylor", votes: 2 },
    )
    .await?;
```

由于 `update_or_insert` 在写入前先检查匹配行，两个并发请求可能会同时执行插入。需要原子性冲突处理时，请优先使用 [`upsert`](#upserts)。

表级更新和删除不能包含 Join、`having`、Union、排序或 `limit`。若需要用这些子句约束写入范围，请改用子查询过滤，例如 `col("id").is_in(db::table(..))`。[模型查询](models.md#deleting-models)会自动为你将其包装在子查询中，因此直接支持 Join、排序和 `limit`。

<a name="deletes"></a>
## 删除（Deletes）

使用 `delete` 删除满足查询条件的行，返回被删除的行数。若要清空整张表并重置自增计数器，请调用 `truncate`：

```rust
db::table("users").filter(col("votes").lt(10)).delete().await?;

db::table("sessions").truncate().await?;
```

在 PostgreSQL 上，`truncate` 会连带截断通过外键引用目标表的其他表。在 SQLite 上，Laravel 会在单个事务中删除所有行并重置计数器，因此通过 `before_starting_transaction` 注册的保护机制同样适用。

<a name="connections-and-transactions"></a>
## 连接与事务

除非通过 `connection` 显式选择其他已配置的连接，否则查询默认在默认数据库连接上运行：

```rust
let signups = db::table("events")
    .connection("reporting")
    .filter(col("kind").eq("signup"))
    .count()
    .await?;
```

在 `db::transaction` 回调内部，该连接上的所有查询构造器调用都会自动在同一事务中运行，确保所有语句一起提交或回滚：

```rust
use laravel::db::{self, col, values};

let (from, to, amount) = (1_i64, 2_i64, 25_i64);

db::transaction(async |_| {
    db::table("accounts").filter(col("id").eq(from)).decrement("balance", amount).await?;
    db::table("accounts").filter(col("id").eq(to)).increment("balance", amount).await?;

    db::table("transfers").insert(values! { from_id: from, to_id: to, amount: amount }).await?;

    Ok(())
})
.await?;
```

当连接配置了[读写分离副本](database.md#read-and-write-connections)时，读取查询会自动路由到副本。若要强制特定查询从主库读取，请在查询上链式调用 `use_write_connection()`。

<a name="pessimistic-locking"></a>
### 悲观锁

当两个并发请求同时读取并更新同一行（例如账户余额）时，一次写入可能会静默覆盖另一次写入。在事务内部，可以使用 `lock_for_update`（阻止其他事务修改或锁定所选行，直到当前事务结束）或 `shared_lock`（允许其他事务读取但阻止修改）来防止竞态条件：

```rust
use laravel::db::{self, col};
use laravel::numeric::Decimal;

let (id, amount) = (1_i64, Decimal::from(25));

db::transaction(async |_| {
    let balance: Decimal = db::table("accounts")
        .filter(col("id").eq(id))
        .lock_for_update()
        .value("balance")
        .await?
        .or_abort(404)?;

    if balance >= amount {
        db::table("accounts").filter(col("id").eq(id)).decrement("balance", &amount).await?;
    }

    Ok(())
})
.await?;
```

加锁查询始终在主库写入连接上运行。SQLite 不支持行级锁，但由于它同一时间只允许一个写入者，你可以安全地配合 [`db::transaction_with_attempts`](database.md#retrying-concurrency-failures) 重试存在竞争的事务。

默认情况下，加锁查询会一直等待直到冲突锁释放。调用 `skip_locked()` 可跳过已被其他事务锁定的行（非常适合多个工作进程从共享表中认领任务的场景）；调用 `no_wait()` 则会在行已被锁定时立即失败返回。在 MySQL 上，这两个方法均需要 MySQL 8.0 或更高版本；在 MariaDB 上，`skip_locked` 需要 MariaDB 10.6 或更高版本：

```rust
let next: Option<i64> = db::table("exports")
    .filter(col("started_at").is_null())
    .order_by("id")
    .skip_locked()
    .value("id")
    .await?;
```

<a name="debugging"></a>
## 调试

若要在不执行查询的情况下查看它将发送给数据库的 SQL 和绑定参数，请调用 `to_sql`：

```rust
let sql = db::table("users").filter(col("votes").gt(100)).to_sql()?;

assert_eq!(sql.text(), r#"select * from "users" where "votes" > $1"#); // 在 PostgreSQL 上
```

每条实际执行的查询也都会分发给你的[查询监听器](database.md#query-diagnostics)。
