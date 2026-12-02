# 搜索

- [简介](#introduction)
- [配置](#configuration)
    - [搜索引擎](#search-engines)
    - [创建索引](#creating-indexes)
- [使模型可搜索](#making-models-searchable)
    - [标记字段](#marking-fields)
    - [特定引擎的行为](#engine-specific-behavior)
    - [命名索引](#naming-the-index)
    - [选择可搜索的行](#choosing-which-rows-are-searchable)
- [搜索](#searching)
    - [过滤与排序](#filtering-and-ordering)
    - [加载关联关系](#loading-relationships)
    - [分页](#pagination)
    - [引擎选项](#engine-options)
- [语义搜索](#semantic-search)
    - [为模型生成嵌入向量](#embedding-your-models)
    - [按语义搜索](#searching-by-meaning)
    - [混合搜索](#hybrid-search)
    - [由引擎生成嵌入向量](#letting-the-engine-embed)
- [保持索引同步](#keeping-the-index-in-sync)
    - [队列化同步](#queueing-syncs)
    - [跳过模型事件的写入](#writes-that-skip-model-events)
    - [暂停同步](#pausing-syncing)
    - [导入与清空](#importing-and-flushing)
- [自定义引擎](#custom-engines)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 可以为你的[模型](models.md)添加全文搜索和语义搜索功能。例如，博客可以让读者按标题和正文搜索文章，同时只显示已发布的条目。你只需在模型上标记搜索应读取的字段，`Post::search("rust")` 就会返回匹配的文章，并像普通模型查询一样支持过滤、排序和分页：

```rust
use laravel::model::model;
use laravel::search::Searchable;
use laravel::time::Timestamp;

#[model(searchable)]
pub struct Post {
    pub id: i64,
    #[search]
    pub title: String,
    #[search(full_text)]
    pub body: String,
    #[search(filterable)]
    pub published: bool,
    #[search(filterable, sortable)]
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Searchable for Post {}
```

随后处理函数将读者的搜索词传给 `Post::search` 以检索匹配的文章：

```rust
let posts = Post::search(terms)
    .filter(Post::published.eq(true))
    .limit(15)
    .get()
    .await?;
```

默认情况下，Laravel 使用 `database` 引擎，它直接针对模型的数据表使用 `LIKE` 条件和数据库的全文索引来运行每次搜索。由于不需要额外的服务，也不需要单独的数据副本，它是起步的绝佳选择。

当你的应用规模超出数据库搜索的能力时（例如当读者期望容错拼写，或单表保存数百万行数据时），你只需更改环境变量即可切换到 [Meilisearch](#meilisearch)、[Typesense](#typesense) 或 [Turbopuffer](#turbopuffer)。这些服务会维护一份可搜索行的专用索引，而 Laravel 会在你的模型发生变化时保持该索引[同步](#keeping-the-index-in-sync)。你的模型定义和搜索查询在不同引擎之间保持完全一致。

<a name="configuration"></a>
## 配置

搜索是一个可选的 Cargo 特性。请在应用的 `Cargo.toml` 中为 `laravel-rust` 启用 `search`：

```toml
[dependencies]
laravel-rust = { version = "1", features = ["database-postgres", "search"] }
```

Laravel 从环境变量读取搜索配置。默认值适用于大多数应用：

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `SEARCH_ENGINE` | `database` | 选择搜索引擎：`database`、`meilisearch`、`typesense`、`turbopuffer` 或 `discard`。 |
| `SEARCH_QUEUE` | `false` | 在[队列任务](#queueing-syncs)中运行索引同步，而不是在请求期间同步。 |
| `SEARCH_PREFIX` | 无前缀 | 在每个索引名称和同步锁键前添加文本（如 `staging_`），以便共享搜索服务或缓存的应用不会发生冲突。 |

<a name="search-engines"></a>
### 搜索引擎

`database` 引擎直接搜索 PostgreSQL、MySQL、MariaDB 和 SQLite，无需额外的环境变量。如果你想禁用索引和搜索（例如在共享生产数据库的预发布服务器上），请设置 `SEARCH_ENGINE=discard`。`discard` 引擎不存储任何内容、不查找任何内容，也绝不会调用你的[嵌入器](#embedding-your-models)。

要使用专用搜索服务，请在 `.env` 文件中设置 `SEARCH_ENGINE` 以及该服务的凭据。

<a name="meilisearch"></a>
#### Meilisearch

[Meilisearch](https://www.meilisearch.com) 是一款开源搜索引擎，你可以自行托管或在 Meilisearch Cloud 上运行。设置 `SEARCH_ENGINE`、服务器 URL 以及主密钥或 API 密钥：

```ini
SEARCH_ENGINE=meilisearch
MEILISEARCH_HOST=http://127.0.0.1:7700
MEILISEARCH_KEY=masterKey
```

`MEILISEARCH_HOST` 默认为 `http://localhost:7700`。对于未设置主密钥启动的本地服务器，可以不设置 `MEILISEARCH_KEY`。

<a name="typesense"></a>
#### Typesense

[Typesense](https://typesense.org) 是一款开源搜索引擎，你可以自行托管或在 Typesense Cloud 上运行。设置 `SEARCH_ENGINE` 以及服务器的主机、端口、协议和 API 密钥：

```ini
SEARCH_ENGINE=typesense
TYPESENSE_HOST=localhost
TYPESENSE_PORT=8108
TYPESENSE_PROTOCOL=http
TYPESENSE_API_KEY=xyz
```

`TYPESENSE_HOST` 默认为 `localhost`，`TYPESENSE_PORT` 默认为 `8108`，`TYPESENSE_PROTOCOL` 默认为 `http`。

<a name="turbopuffer"></a>
#### Turbopuffer

[Turbopuffer](https://turbopuffer.com) 是一款基于对象存储构建的托管搜索引擎。设置 `SEARCH_ENGINE`、API 密钥，以及与默认值 `gcp-us-central1` 不同的区域（如有）：

```ini
SEARCH_ENGINE=turbopuffer
TURBOPUFFER_API_KEY=your-api-key
TURBOPUFFER_REGION=gcp-us-central1
```

<a name="creating-indexes"></a>
### 创建索引

专用搜索引擎会跟踪从你的[字段标记](#marking-fields)派生出的索引设置，例如哪些字段可搜索、可过滤和可排序。运行 `search:index` 可创建缺失的索引并推送这些设置：

```shell
laravel search:index
```

是否需要提前运行 `search:index` 取决于具体引擎：

- **Meilisearch** 在过滤、排序或使用嵌入器之前必须先运行 `search:index`，因为在推送这些设置之前 Meilisearch 会拒绝过滤和排序请求。Laravel 会等待设置更新完成，以便部署后立即进行的搜索能够使用它们。
- **Typesense** 会在首次写入时自动创建缺失的集合，因此你只需在向现有集合添加新的标记字段时运行 `search:index`。
- **Turbopuffer** 会在每次写入时自动创建命名空间并应用架构，因此无需先运行 `search:index` 即可立即开始写入文档（运行它会在下一次写入前提前推送架构更改）。
- **`database` 和 `discard`** 不维护单独的索引，因此 `search:index` 和 `search:delete-index` 会报告无需执行任何操作。

Typesense 和 Turbopuffer 都无法更改现有字段的类型，因此在更改已标记字段的 Rust 类型后，请运行 `search:delete-index`、`search:index` 和 `search:import` 来重建索引。在没有任何变更时再次运行 `search:index` 也是安全的，因此你仍然可以将其放在部署脚本中 `search:import` 之前。

要创建或更新单个模型的索引，请传入其结构体名称或索引名称（无论是否带 `SEARCH_PREFIX` 均可，因此当存在 `staging_` 前缀时，`staging_posts` 和 `posts` 都会匹配 `Post`）：

```shell
laravel search:index Post
```

搜索尚未存在的索引会返回空结果（`raw` 返回 `null`）而不会报错，因此页面在首次导入前仍可正常工作。如果新服务器上的搜索什么都找不到，请检查 `SEARCH_PREFIX` 是否与创建索引时使用的前缀一致。

要删除索引及其所有文档和设置（例如在使用 `searchable(index = "..")` 重命名索引后），请传入模型名称或索引名称运行 `search:delete-index`。除非名称已以 `SEARCH_PREFIX` 开头，否则系统会自动添加该前缀：

```shell
laravel search:delete-index Post
laravel search:delete-index old_posts
```

当索引不存在时，该命令会提示没有可删除的内容并依然成功退出（在所有引擎和任意名称上均如此），因此删除旧索引的部署脚本可以安全地重复运行。

<a name="making-models-searchable"></a>
## 使模型可搜索

要使模型可搜索，请在其 `#[model(..)]` 属性中添加 `searchable`，使用 `#[search]` 标记搜索需要读取的字段，并实现 `Searchable`。`Searchable` 上的每个方法都有默认实现，因此一个空块即可开始：

```rust
// src/models/post.rs
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable)]
pub struct Post {
    pub id: i64,
    #[search]
    pub title: String,
    #[search(filterable)]
    pub published: bool,
}

impl Searchable for Post {}
```

<a name="marking-fields"></a>
### 标记字段

搜索仅读取你标记的字段，因此诸如 `stripe_customer_id` 之类未标记的列不会进入索引。裸写的 `#[search]` 会将字段标记为可搜索文本。要在支持字段权重的引擎上使某个文本字段的匹配排名高于另一个字段，请传入 `weight`：

```rust
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable)]
pub struct Post {
    pub id: i64,
    #[search(weight = 3)]
    pub title: String,
    #[search]
    pub body: String,
}

impl Searchable for Post {}
```

过滤和排序同样需要标记，因为搜索只能针对索引跟踪的字段进行过滤或排序。将字段标记为 `filterable` 即可在搜索查询中进行过滤，标记为 `sortable` 即可进行排序。单个字段可以同时带有这两个标记：

```rust
#[search(filterable, sortable)]
pub created_at: Timestamp,
```

文本字段也可以同时是可过滤或可排序的。当一个字段既要匹配搜索词又要允许过滤时（例如读者既可以输入搜索词又可以从下拉菜单选择的分类），请在 `filterable` 或 `sortable` 旁边加上 `text`：

```rust
#[search(text, filterable)]
pub category: String,
```

每个字段标记控制索引如何处理该字段：

| 标记 | 用途 |
| --- | --- |
| `#[search]` 或 `#[search(text)]` | 将字段标记为可搜索文本。 |
| `#[search(weight = 3)]` | 在支持权重的引擎上，使该文本字段中的匹配排名高于权重较低的字段。 |
| `#[search(filterable)]` | 使字段可用于搜索过滤。 |
| `#[search(sortable)]` | 使字段可用于对搜索结果排序。 |

文本标记适用于 `String` 字段，而 `filterable` 和 `sortable` 适用于任何标量列。模型的主键始终会被索引，无需标记即可过滤或排序。主键不能标记为文本搜索；如果查询条件可能是 ID，请改在处理函数中按主键查找该行。

<a name="engine-specific-behavior"></a>
### 特定引擎的行为

虽然你的模型定义和搜索查询在不同引擎间保持一致，但每个引擎在匹配文本、索引字段和排序结果方面各有特点和细微差异。选择或切换引擎时请留意以下细节。

<a name="database-engine"></a>
#### Database

在 `database` 引擎上，裸写的 `#[search]` 会执行不区分大小写的子串 `LIKE` 匹配（`%terms%`），并忽略 `weight`。为了在数据库查询中获得更好的性能或更严格的匹配，你可以使用另外两个文本标记：

- `#[search(prefix)]` 执行可以使用标准索引的前缀 `LIKE` 匹配（`terms%`），适合邮箱地址或 slug 等字段。
- `#[search(full_text)]` 执行按相关性排名的基于词的全文搜索，适合个人简介或文章正文等长文本。

```rust
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable)]
pub struct User {
    pub id: i64,
    #[search]
    pub name: String,
    #[search(prefix)]
    pub email: String,
    #[search(full_text)]
    pub bio: String,
}

impl Searchable for User {}
```

专用引擎会将 `prefix` 和 `full_text` 视为与 `#[search]` 相同，因为它们已经自动处理分词、前缀匹配和全文索引。

在 PostgreSQL、MySQL 和 MariaDB 上，`full_text` 字段需要全文索引。请在表的迁移中使用 [`table.full_text`](schema.md#creating-indexes) 创建它：

```rust
table.text("body");
table.full_text(["body"]);
```

<a name="meilisearch-and-typesense"></a>
#### Meilisearch 与 Typesense

Meilisearch 和 Typesense 匹配带有拼写容错的完整单词和单词前缀，而不是任意子串，因此 `onara` 不会匹配“Editorial Carbonara”，而 `otw` 会匹配“Taylor Otwell”。

在 Typesense 上，主键以文本形式存储，因此搜索无法按主键排序，也无法使用 `lt`、`le`、`gt` 或 `ge` 对其进行过滤（仅支持 `eq`、`ne`、`is_in` 和 `is_not_in`）。

<a name="turbopuffer-engine"></a>
#### Turbopuffer

Turbopuffer 匹配完整单词，并将搜索词的最后一个单词视为前缀。Turbopuffer 不支持对带有搜索词的查询进行排序，因此除非搜索词为空，否则 `order_by`、`latest` 和 `oldest` 在该引擎上会失败。

<a name="naming-the-index"></a>
### 命名索引

默认情况下，每个可搜索模型的索引都以其表名命名，并在前面加上 `SEARCH_PREFIX`。在 `database` 引擎上，索引就是表本身。如果你希望使用不同的索引名称（例如当两个模型共享同一张表时），请向 `searchable` 传入 `index`：

```rust
#[model(searchable(index = "articles"))]
pub struct Post {
    // ...
}
```

<a name="choosing-which-rows-are-searchable"></a>
### 选择可搜索的行

默认情况下，模型表中的每一行都是可搜索的。当只有部分行应该出现在搜索结果中时（例如只包含已发布的文章而不包含草稿），请在 `Searchable` 上实现 `indexed`。它会接收模型的查询并对其进行缩小。每次搜索、同步和导入都会从它返回的查询开始：

```rust
use laravel::db::Builder;
use laravel::search::Searchable;

impl Searchable for Post {
    fn indexed(query: Builder<Self>) -> Builder<Self> {
        query.filter(Post::published.eq(true))
    }
}
```

由于 `indexed` 使用普通的模型查询，因此它支持任意条件，包括关联条件和使用 `with` 进行预加载。例如，论坛可能只让至少有一条回复的帖子可搜索。关联关系的 `exists` 条件来自 `Relation` 特征（trait），因此在模型文件中导入它：

```rust
use laravel::db::Builder;
use laravel::model::Relation;
use laravel::search::Searchable;

impl Searchable for Post {
    fn indexed(query: Builder<Self>) -> Builder<Self> {
        query.filter(Post::comments.exists())
    }
}
```

<a name="searching"></a>
## 搜索

在模型的 `#[model(searchable)]` 属性中添加 `searchable` 会为模型提供一个 `search` 方法。将搜索词传给 `Post::search` 并调用 `get` 即可检索匹配的模型，默认按相关性排名。例如，下面这个处理函数使用 [`#[laravel::query]`](requests.md#query-string-input) 结构体读取 `q` 查询参数，并将匹配的文章作为 JSON 返回：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[laravel::query]
pub struct PostSearch {
    #[default]
    q: String,
}

pub async fn index(
    Query(search): Query<PostSearch>,
) -> laravel::Result<Json<Vec<Post>>> {
    let posts = Post::search(&search.q).get().await?;

    Ok(Json(posts))
}
```

除了 `get`，你还可以仅获取最佳匹配、限制结果数量，或仅检索匹配的主键而不加载模型：

```rust
let post = Post::search("rust").first().await?;

let posts = Post::search("rust").limit(5).get().await?;

let ids = Post::search("rust").keys().await?;
```

`first` 返回 `Option<Post>`，当没有行匹配时为 `None`。

`Post::search` 返回 `laravel::search::Query<Post>`。如果多个处理函数为其搜索添加了相同的过滤条件（例如公开搜索页和管理后台页面都只搜索已发布的文章），你可以编写一个接收并返回该类型的函数：

```rust
use laravel::search::Query;

use crate::models::Post;

fn published(search: Query<Post>) -> Query<Post> {
    search.filter(Post::published.eq(true))
}
```

<a name="filtering-and-ordering"></a>
### 过滤与排序

搜索接受与模型查询相同的过滤条件。例如，博客的搜索框可以将结果限制为已发布的文章：

```rust
let posts = Post::search(terms)
    .filter(Post::published.eq(true))
    .get()
    .await?;
```

默认情况下，结果按相关性排名。如果你的搜索页面允许用户覆盖相关性排名（例如按最新优先排序匹配的文章，或按价格排序商品），请调用 `order_by`、`latest` 或 `oldest`：

```rust
let posts = Post::search(terms)
    .filter(Post::published.eq(true))
    .latest(Post::created_at)
    .get()
    .await?;
```

有些过滤条件仅在读者主动选择时才适用，例如从搜索框旁的下拉菜单中选择了某个分类。无需分多步构建搜索，只需将可选值传给 `when_some`。Laravel 仅在值为 `Some` 时应用过滤条件，并将内部的值传递给闭包。如果 `Post` 有一个标记为 `#[search(filterable)]` 的 `category` 字段，处理函数可以仅在请求包含 `category` 查询参数时对其进行过滤：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[laravel::query]
pub struct PostSearch {
    #[default]
    q: String,
    category: Option<String>,
}

pub async fn index(
    Query(search): Query<PostSearch>,
) -> laravel::Result<Json<Vec<Post>>> {
    let posts = Post::search(&search.q)
        .when_some(search.category, |query, category| {
            query.filter(Post::category.eq(category))
        })
        .get()
        .await?;

    Ok(Json(posts))
}
```

`when` 对 `bool` 起相同的作用，例如 `.when(only_published, |search| search.filter(Post::published.eq(true)))`。

每个 `filter` 使用 `eq`、`ne`、`lt`、`le`、`gt` 或 `ge` 将一个字段与单个值进行比较，或者使用 `is_in` 或 `is_not_in` 与值列表进行比较。每条匹配结果必须通过你添加的每一个过滤条件。要匹配某个字段的多个值之一（例如属于两个分类之一的文章），请使用 `is_in`：

```rust
let posts = Post::search(terms)
    .filter(Post::published.eq(true))
    .filter(Post::category.is_in(["go", "rust"]))
    .get()
    .await?;
```

过滤条件必须针对标记为 `filterable` 的字段或模型的主键，排序必须针对标记为 `sortable` 的字段或主键。

搜索查询不支持复合条件（`&`、`|`、`!`）以及仅限 SQL 的条件（`like`、关联 `has`、`db::raw!`）。请将仅限 SQL 的约束放在 [`indexed`](#choosing-which-rows-are-searchable) 中。

<a name="loading-relationships"></a>
### 加载关联关系

当结果需要关联模型时（例如每篇文章的作者），请调用 `with`。它会像模型查询的 `with` 一样将[关联关系预加载](model-relationships.md#eager-loading)到返回的模型上：

```rust
let posts = Post::search(terms)
    .with(Post::author)
    .get()
    .await?;
```

要在每次搜索该模型时都预加载某个关联关系，请在 [`indexed`](#choosing-which-rows-are-searchable) 内部调用 `with`。

<a name="pagination"></a>
### 分页

要对搜索结果分页，请调用 `paginate` 或 `simple_paginate`。两者都会返回与模型查询相同的[分页器](pagination.md)，并且其分页链接会保留请求的完整查询字符串，因此 `/posts?q=rust` 的第 2 页会链接到 `/posts?q=rust&page=2`：

```rust
use laravel::pagination::Paginator;
use laravel::prelude::*;

use crate::models::Post;

#[laravel::query]
pub struct PostSearch {
    #[default]
    q: String,
}

pub async fn index(
    Query(search): Query<PostSearch>,
) -> laravel::Result<Json<Paginator<Post>>> {
    let posts = Post::search(&search.q)
        .filter(Post::published.eq(true))
        .paginate(15)
        .await?;

    Ok(Json(posts))
}
```

`paginate` 会统计所有匹配的行以便显示总页数。如果你只需要上一页和下一页链接，请调用 `simple_paginate` 以跳过计数查询。

<a name="engine-options"></a>
### 引擎选项

每个搜索服务都提供了一些 Laravel 未封装的设置，例如 Meilisearch 的 `matchingStrategy` 或 Typesense 的 `num_typos`。将它们作为 JSON 传给 `options`，Laravel 会将其合并到发出的请求中。`database` 引擎不会发送网络请求，因此在该引擎上使用 `options` 或 `raw` 会失败：

```rust
use serde_json::json;

let posts = Post::search(terms)
    .options(json!({ "matchingStrategy": "all" }))
    .get()
    .await?;
```

当你需要的不只是加载好的模型，而是引擎响应的更多内容（例如 Meilisearch 的高亮片段）时，请调用 `raw` 替代 `get`。它会以 `serde_json::Value` 形式返回引擎的完整 JSON 响应。默认情况下，Laravel 只向 Meilisearch 和 Typesense 请求每个文档的主键，因此当你想在原始响应中获取额外字段时，请在 Meilisearch 上传入 `attributesToRetrieve`（或在 Typesense 上传入 `include_fields`）：

```rust
use serde_json::json;

let response = Post::search(terms)
    .options(json!({
        "attributesToRetrieve": ["id", "title"],
        "attributesToHighlight": ["title"],
    }))
    .raw()
    .await?;

if let Some(hits) = response["hits"].as_array() {
    for hit in hits {
        let id = hit["id"].as_i64();
        let highlighted = hit["_formatted"]["title"].as_str();
        // ...
    }
}
```

任何与 Laravel 发送的参数同名的选项都会替换 Laravel 的值。例如，传入 Meilisearch 的 `filter` 会替换 Laravel 生成的过滤条件，而传入 `limit` 会覆盖 Laravel 的分页大小。

传入原生过滤选项也是表达跨不同字段的 `OR` 条件的方式。由于它会替换 Laravel 构建的所有过滤条件（包括诸如 `team_id` 之类的租户过滤条件），请务必在表达式中包含所有必需的条件。例如，在 Meilisearch 上，当 `team_id`、`shared` 和 `user_id` 均标记为 `filterable` 时：

```rust
let filter = format!(
    "team_id = {} AND (shared = true OR user_id = {})",
    user.team_id, user.id
);

let posts = Post::search(terms)
    .options(json!({ "filter": filter }))
    .get()
    .await?;
```

<a name="semantic-search"></a>
## 语义搜索

文本搜索查找包含读者所用词语的文章，但读者经常会用不同的词语来描述他们想要的内容。搜索“pasta recipes”的人想找的可能是你标题为“How I make carbonara”的文章，尽管文中从未出现“pasta”一词。

语义搜索按含义进行匹配。嵌入模型会将每篇文章的文本转换为一个嵌入向量（一组数字，使含义相近的文本彼此靠近），每次搜索都会将读者的搜索词与存储的嵌入向量进行比较。

<a name="embedding-your-models"></a>
### 为模型生成嵌入向量

要使模型支持按含义搜索，请在 `#[model(..)]` 中声明其嵌入向量以及嵌入模型生成的维度数（例如 OpenAI 的 `text-embedding-3-small` 为 1,536）：

```rust
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable(embedding(dimensions = 1536)))]
pub struct Post {
    pub id: i64,
    #[search(weight = 3)]
    pub title: String,
    #[search(full_text)]
    pub body: String,
}

impl Searchable for Post {}
```

Laravel 存储这些向量的方式取决于你的搜索引擎：

- **Meilisearch、Typesense 和 Turbopuffer** 会将每个模型的嵌入向量直接连同其他字段一起存储在搜索索引中，因此数据库表不需要 `embedding` 列。在添加 `embedding(...)` 后，请运行 `search:index`（在 Meilisearch 和 Typesense 上）使索引包含向量字段，然后运行 [`search:import`](#importing-and-flushing) 为现有行生成嵌入向量。
- **`database`** 会将每个模型的嵌入向量存储在模型表名为 `embedding` 的向量列中（支持带有 pgvector 的 PostgreSQL 和 MariaDB 11.7+）。

<a name="storing-embeddings-in-your-database"></a>
#### 在数据库中存储嵌入向量

如果你使用的是 `database` 引擎，请在迁移中添加一个具有相同维度数的可空 `embedding` 向量列。模型结构体本身无需为此添加字段：

```rust
table.vector("embedding", 1536).nullable();
```

在 PostgreSQL 上，你可以链式调用 `.index()` 以添加 HNSW 向量索引，从而加快大表上的语义搜索速度。要了解更多，请参阅[表结构构造器指南的向量列章节](schema.md#vector-columns)：

```rust
table.vector("embedding", 1536).nullable().index();
```

<a name="registering-an-embedder"></a>
#### 注册嵌入器

Laravel 本身不会调用嵌入服务提供商，因此请在 `src/app.rs` 中使用 `app.search().embed_with` 注册一个嵌入器函数。你的嵌入器接收 `Vec<String>`，并按相同顺序为每个输入文本返回一个 `laravel::db::Vector`：

```rust
// src/app.rs
use laravel::db::Vector;

Application::configure()
    .with_services(|app| {
        app.search().embed_with(|texts: Vec<String>| async move {
            // Generate embeddings with OpenAI or another provider...
            Ok(Vec::<Vector>::new())
        });
    })
    // ...
```

注册后，每当模型[同步](#keeping-the-index-in-sync)时，Laravel 就会为其生成嵌入向量（每次调用最多 100 行）。在 `database` 引擎上，Laravel 仍会在 `create!` 之后以及已标记字段更新之后为模型生成嵌入向量，并将向量保存到 `embedding` 列中，而不会触发另一次同步。要为已存在的行生成嵌入向量，请运行 [`search:import`](#importing-and-flushing)。

<a name="customizing-the-embedded-text"></a>
#### 自定义用于嵌入的文本

默认情况下，Laravel 会嵌入所有标记为搜索的非空文本字段（`#[search]`、`prefix`、`full_text` 或 `weight`），并以空行连接。未标记的列绝不会被嵌入或发送到索引。

要自定义要嵌入的文本（例如当正文超出模型的 token 限制时仅嵌入标题），请实现 `embedding_input`。由于 Laravel 无法判断 `embedding_input` 读取了哪些列，因此除非你还覆盖了 [`needs_reindex`](#keeping-the-index-in-sync)，否则返回 `Some` 会在每次更新时都触发同步：

```rust
use laravel::search::Searchable;

impl Searchable for Post {
    fn embedding_input(&self) -> Option<String> {
        Some(self.title.clone())
    }
}
```

当要嵌入的文本为空白时，Laravel 会跳过调用嵌入器并清除模型已存储的嵌入向量。

<a name="searching-by-meaning"></a>
### 按语义搜索

调用 `semantic` 可按存储的嵌入向量与读者搜索词嵌入向量的接近程度对文章排名，最相似的排在最前面。Laravel 会在搜索运行时为搜索词生成嵌入向量，并且不直接匹配文章文本，因此“pasta recipes”能够找到关于 carbonara 的文章：

```rust
let posts = Post::search("pasta recipes")
    .semantic()
    .limit(10)
    .get()
    .await?;
```

接近程度通过余弦相似度衡量，其中 `1` 表示含义完全相同，无关文本的值趋近于 `0`。在 `database` 引擎上，语义搜索默认保留相似度至少为 `0.4` 的文章。Meilisearch、Typesense 和 Turbopuffer 则会对每篇文章按相似度排名，没有截断阈值。传入 `min_similarity` 可自行设置截断阈值：

```rust
let posts = Post::search(terms)
    .semantic()
    .min_similarity(0.5)
    .paginate(15)
    .await?;
```

在 Meilisearch 上，`min_similarity` 是 Meilisearch 排名分数的阈值而非余弦相似度阈值，在那里含义无关的文章得分大约为 0.5。Turbopuffer 没有相似度截断功能，因此在那里使用 `min_similarity` 会失败。

由于不同嵌入模型的余弦相似度分布各异，你可能需要针对自己的数据测试几个示例查询，并在开始出现不相关结果的位置提高阈值来调优 `min_similarity`。

过滤条件、`with`、`limit` 和分页的用法与文本搜索相同。由于排序由相似度决定，因此在语义搜索中同时使用 `order_by`、`latest` 或 `oldest` 会因冲突而报错。搜索词为空白的语义搜索或混合搜索也会失败，因为没有含义可供比较，因此请在搜索框为空时回退到文本搜索。

<a name="hybrid-search"></a>
### 混合搜索

语义搜索可能会漏掉包含精确关键词或产品编号的文章，而文本搜索则会漏掉用不同词语表达相同意思的文章。调用 `hybrid` 会将两者结合起来，合并文本排名和语义排名，使在两方面都得分较高的文章排在最前面：

```rust
let posts = Post::search(terms).hybrid().paginate(15).await?;
```

文本排名和语义排名默认具有相等的权重（`1.0` 和 `1.0`）。要强调其中一方，请调用 `weights`，依次传入文本权重和语义权重。这两个数字是相对值：传入 `1.0` 和 `2.0` 会赋予语义含义两倍于文本匹配的影响力，这在读者很少能猜中你精确术语的帮助中心中非常有效：

```rust
let posts = Post::search(terms)
    .hybrid()
    .weights(1.0, 2.0)
    .paginate(15)
    .await?;
```

`min_similarity` 用于设置混合搜索中语义部分的最低相似度，从而确保既不匹配读者用词也不匹配其含义的文章永远不会出现。

每个引擎合并两种排名的方式各有不同，因此同一搜索在不同引擎上的文章排序可能会有所差异。

<a name="letting-the-engine-embed"></a>
### 由引擎生成嵌入向量

如果你不希望从应用内部调用嵌入服务提供商，Meilisearch、Typesense 和 Turbopuffer 可以自行对你的文档和搜索词生成嵌入向量。你的模型只需带有标准的 `#[model(searchable)]` 属性和文本标记，无需 `embedding(...)` 声明，也无需 `embed_with` 回调：

```rust
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable)]
pub struct Post {
    pub id: i64,
    #[search(weight = 3)]
    pub title: String,
    #[search]
    pub body: String,
}

impl Searchable for Post {}
```

按照下面任一示例为你选择的引擎配置嵌入环境变量后，`semantic()` 和 `hybrid()` 即可自动工作。

<a name="typesense-embeddings"></a>
#### Typesense

将 `TYPESENSE_EMBEDDING_MODEL` 设置为 Typesense 支持的模型（例如其内置的 `ts/all-MiniLM-L12-v2`），然后运行 `laravel search:index`。该命令会添加一个 `embedding` 字段，由 Typesense 根据模型的文本字段计算得出：

```ini
TYPESENSE_EMBEDDING_MODEL=ts/all-MiniLM-L12-v2
```

<a name="turbopuffer-embeddings"></a>
#### Turbopuffer

将 `TURBOPUFFER_EMBEDDING_MODEL` 设置为你所在区域可用的 [Turbopuffer 嵌入模型](https://turbopuffer.com/docs/embedding)之一。Laravel 会将每篇文章的文本字段以空行连接后写入 `embedding_input` 属性，由 Turbopuffer 进行嵌入：

```ini
TURBOPUFFER_EMBEDDING_MODEL=openai/text-embedding-3-small
```

由于 Turbopuffer 按嵌入的 token 数量计费，请仅运行一次 `laravel search:import` 为现有行生成嵌入向量，而不要在每次部署时都运行。如果命名空间中已经包含设置 `TURBOPUFFER_EMBEDDING_MODEL` 之前写入的文档，请使用 `search:delete-index`、`search:index` 和 `search:import` 重建命名空间。

<a name="meilisearch-embeddings"></a>
#### Meilisearch

对于 Meilisearch 自行运行的模型，将 `MEILISEARCH_EMBEDDING_SOURCE` 设置为 `huggingFace`，或设置为 `openAi`，并在 `MEILISEARCH_EMBEDDING_MODEL` 中指定模型名称。使用 OpenAI 模型时还需要设置 `MEILISEARCH_EMBEDDING_API_KEY`：

```ini
MEILISEARCH_EMBEDDING_SOURCE=huggingFace
MEILISEARCH_EMBEDDING_MODEL=BAAI/bge-small-en-v1.5
```

```ini
MEILISEARCH_EMBEDDING_SOURCE=openAi
MEILISEARCH_EMBEDDING_MODEL=text-embedding-3-small
MEILISEARCH_EMBEDDING_API_KEY=sk-...
```

由于 Meilisearch 将嵌入器配置存储在每个索引的设置中，因此请运行 `laravel search:index`（即使是在尚无数据的新应用中）以在可搜索索引上注册该嵌入器。Meilisearch 会嵌入每个模型以空行连接的已标记文本字段的前 400 个字节。

如果你日后更改了来源、模型或已标记的文本字段（或取消设置 `MEILISEARCH_EMBEDDING_SOURCE`），请再次运行 `laravel search:index` 以更新或移除嵌入器。

如果你更希望自行在每个索引的设置中配置嵌入器（例如带有自定义 `documentTemplate` 的嵌入器，参见 [Meilisearch 的 AI 搜索指南](https://www.meilisearch.com/docs/capabilities/hybrid_search/getting_started)），请改为将 `MEILISEARCH_EMBEDDER` 设置为其名称。Laravel 随后会直接使用该嵌入器进行搜索，而不会修改其设置：

```ini
MEILISEARCH_EMBEDDER=posts
```

<a name="keeping-the-index-in-sync"></a>
## 保持索引同步

每当应用在可搜索模型上调用 `create!`、`update!`、`delete` 或 `destroy` 时，Laravel 都会在写入所在的[数据库事务](database.md#transactions)提交后同步该行。如果事务回滚，则不会进行任何同步。

Typesense 和 Turbopuffer 会在返回时立即反映已同步的写入。Meilisearch 则在后台异步应用写入，因此新建或更新的文章在写入完成后可能需要片刻才会出现在搜索结果中。

每次同步都会通过 [`indexed`](#choosing-which-rows-are-searchable) 重新读取该行。如果 `indexed` 仍然返回该行，Laravel 会将其已标记的字段发送到索引。如果不返回（例如文章被取消发布或删除），Laravel 会从索引中移除该行。

更新操作仅在更改了已标记字段或主键时才会同步，因此更新诸如浏览量之类的未标记列会跳过同步。定义了 `indexed` 或 `embedding_input` 的模型会在每次更新时同步，因为 Laravel 无法判断这些方法读取了哪些列。若要改为控制哪些列的变更触发同步，请覆盖 `needs_reindex`：

```rust
use laravel::model::Changes;
use laravel::search::Searchable;

impl Searchable for Post {
    fn needs_reindex(&self, changes: &Changes<Self>) -> bool {
        changes.has(Post::title) || changes.has(Post::author_id)
    }
}
```

如果搜索引擎在同步期间失败（例如搜索服务不可达），由于行已经保存，数据库写入仍然会成功。Laravel 不会让写入失败，而是会[报告](errors.md#reporting-errors)带有模型名称和主键的同步错误，而 `create!`、`update!`、`delete` 或外层事务会照常返回。若要在短暂中断期间自动重试，请启用[队列化同步](#queueing-syncs)。服务恢复后，将受影响的行传给 `search::sync` 或运行 `search:import` 以重新同步整张表。由于你是直接调用 `search::sync`，它会将同步错误返回给调用方。

`database` 引擎直接查询数据表，没有单独的索引需要同步，但[声明了嵌入向量](#embedding-your-models)的模型的嵌入向量除外。

<a name="queueing-syncs"></a>
### 队列化同步

默认情况下，Laravel 会在模型写入返回前同步索引。在生产环境中，请设置 `SEARCH_QUEUE=true`，使同步在[队列](queues.md)上运行，从而避免较慢的搜索服务拖慢 Web 请求：

```ini
SEARCH_QUEUE=true
```

当编辑在一分钟内多次保存文章时，索引只需要最终版本。Laravel 会对单行同步进行[防抖（debounce）](queues.md#debounced-jobs)，使任务在运行前等待 5 秒以观察是否有进一步编辑（最长等待 1 分钟）。如果搜索服务暂时不可用，队列化同步会以 1 秒、5 秒和 30 秒的退避间隔最多重试 10 次，然后移至失败任务表，并附带包含模型名称和主键的错误（例如 ``syncing `Post` 42: ...``）。

每次单行同步还会在默认[缓存](cache.md)存储中对该行获取锁，以便较旧、较慢的同步不会覆盖较新的同步。如果队列化同步发现该行已被锁定，它会将自身重新释放回队列等待一秒，这会计入其 10 次尝试次数中。由于防抖和行锁都保存在缓存中，因此在生产环境中请使用诸如 `database` 或 `redis` 的共享缓存存储。

要调整防抖窗口，请创建一个 `src/config/search.rs` [配置文件](configuration.md#config-files)并在 `src/config/mod.rs` 中注册它：

```rust
// src/config/search.rs
use laravel::config::search::Search;
use laravel::config::{self, Env};
use laravel::time::ToSpan;

#[config::section]
fn search(env: &Env) -> Search {
    Search {
        debounce_for: 10.seconds().into(),
        max_wait: 2.minutes().into(),
        ..Search::from_env(env)
    }
}
```

<a name="writes-that-skip-model-events"></a>
### 跳过模型事件的写入

诸如 `Post::query().filter(..).update()`、`insert` 和 `upsert` 之类的批量查询操作不会分发[模型事件](models.md#events)，因此 Laravel 不会自动同步它们。执行批量写入后，请将同一查询传给 `search::sync`:

```rust
use laravel::search;

Post::query()
    .filter(Post::author_id.eq(author.id))
    .update()
    .published(false)
    .await?;

search::sync(Post::query().filter(Post::author_id.eq(author.id))).await?;
```

`search::sync` 接受模型查询、单个模型（如 `&post`）或模型列表。它会提取主键，通过 [`indexed`](#choosing-which-rows-are-searchable) 按每批 500 条重新查询数据库，更新或插入仍然匹配的行，并移除不再存在或不再匹配 `indexed` 的任何主键。当 `SEARCH_QUEUE=true` 时，它会每 500 行分发一个队列任务，且不进行防抖。

如果你已经拥有要移除的记录 ID，`Post::destroy(ids).await?` 会删除它们并自动同步索引。对于基于查询的批量删除，由于 `search::sync` 无法看到已被删除的行，请先加载文章，执行删除，然后再将它们传给 `search::sync` 以从索引中移除：

```rust
use laravel::search;

let posts = Post::query().filter(Post::author_id.eq(author.id));
let deleted = posts.get().await?;

posts.delete().await?;

search::sync(&deleted).await?;
```

<a name="pausing-syncing"></a>
### 暂停同步

当你需要写入大量行而不想逐行同步时（例如在随后会导入整张表的数据填充器中），请将写入操作包装在 `search::without_syncing` 中：

```rust
use laravel::search;

search::without_syncing(async || {
    // Create the posts...
    Ok(())
})
.await?;
```

其他模型事件监听器在 `without_syncing` 内仍会继续运行。在闭包内显式调用 `search::sync` 仍然会同步你传入的行。在[数据库事务](database.md#transactions)内部执行的写入即使在事务提交后也不会同步，无论 `without_syncing` 是包裹事务还是在事务内部运行。

在暂停同步的数据填充器或使用批量 `insert` 插入行的数据填充器运行之后，请运行 `search:import`，使索引包含新文章：

```shell
laravel db:seed
laravel search:import Post
```

<a name="importing-and-flushing"></a>
### 导入与清空

当你使现有模型可搜索或更改其标记时，请运行 `search:import`，它会按每批 500 条更新或插入 `indexed` 返回的每一行，就地更新现有文档。当 `SEARCH_QUEUE=true` 时，Laravel 会改为每 500 行队列化一个任务。请传入模型的结构体名称或索引名称（带或不带 `SEARCH_PREFIX` 均可）：

```shell
laravel search:import Post
```

要在导入前清空索引（例如移除不再匹配 `indexed` 的过期文档），请传入 `--fresh`。要移除模型索引中的所有文档而不重新导入，请运行 `search:flush`：

```shell
laravel search:import Post --fresh
laravel search:flush Post
```

对于[声明了嵌入向量](#embedding-your-models)的模型，`search:import` 还会为每一行重新生成嵌入向量（包括在 `database` 引擎上填充 `embedding` 列）。在切换嵌入模型或更改模型要嵌入的文本后，请运行该命令。由于 Laravel 以每批 100 行调用你的嵌入服务提供商，导入大型数据表可能需要一些时间。

<a name="custom-engines"></a>
## 自定义引擎

如果你想使用 Laravel 未内置的搜索服务（例如 Algolia），请为你自己的类型实现 `search::Engine`。引擎负责存储 Laravel 发送的文档，并返回匹配行的主键来响应搜索。Laravel 会在调用引擎前根据你的标记验证过滤条件和排序，然后加载返回主键对应的模型：

```rust
use laravel::search::{Document, Engine, Hits, Index, Search};
use serde_json::Value;

pub struct Algolia {
    pub app_id: String,
}

impl Engine for Algolia {
    async fn upsert(
        &self,
        index: &Index,
        documents: &[Document],
    ) -> laravel::Result<()> {
        // Send the documents to Algolia...
        todo!()
    }

    async fn delete(&self, index: &Index, keys: &[Value]) -> laravel::Result<()> {
        // Remove the documents with these keys...
        todo!()
    }

    async fn search(&self, index: &Index, search: &Search) -> laravel::Result<Hits> {
        // Search Algolia and return the keys it finds...
        todo!()
    }

    async fn flush(&self, index: &Index) -> laravel::Result<()> {
        // Remove every document...
        todo!()
    }

    async fn sync_index(&self, index: &Index) -> laravel::Result<()> {
        // Create the index when it's missing, and send its settings...
        todo!()
    }

    async fn delete_index(&self, name: &str) -> laravel::Result<bool> {
        // Delete the index, returning whether it existed...
        todo!()
    }
}
```

接下来，在 `src/config/search.rs` 中使用 `EngineConfig::custom` 选择该引擎并附加你的配置结构体：

```rust
// src/config/search.rs
use laravel::config::search::{EngineConfig, Search};
use laravel::config::{self, Env};

#[derive(Debug)]
pub struct AlgoliaSettings {
    pub app_id: String,
}

#[config::section]
fn search(env: &Env) -> Search {
    let settings = AlgoliaSettings {
        app_id: env.get("ALGOLIA_APP_ID").unwrap_or_default(),
    };

    Search {
        engine: EngineConfig::custom("algolia").settings(settings).into(),
        ..Search::from_env(env)
    }
}
```

最后，在 `src/app.rs` 中以相同名称注册引擎工厂。Laravel 会在首次搜索或同步时调用该工厂，并通过 `definition.settings` 传入你的配置：

```rust
// src/app.rs
Application::configure()
    .with_services(|app| {
        app.search().extend("algolia", async |_app, definition| {
            let settings = definition.settings::<AlgoliaSettings>()?;

            Ok(Algolia {
                app_id: settings.app_id.clone(),
            })
        });
    })
```

扩展包也可以在其[服务提供者](packages.md#service-providers)的 `register` 方法中注册自定义引擎。如果 `SEARCH_ENGINE` 指定了一个未注册的引擎名称，应用将在启动时失败并指出该名称。

<a name="testing"></a>
## 测试

大多数可搜索模型的测试都应在 `database` 引擎上运行。新建应用会在 `src/testing.rs` 中固定 `SEARCH_ENGINE=database`，因此即使你的 `.env` 在开发时选择了 Meilisearch，测试也会使用数据库引擎。`database` 引擎直接搜索测试数据库，因此创建并搜索文章的测试除了常规的[测试数据库](testing.md#refreshing-the-database)外无需任何搜索服务或额外设置：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_search_page_finds_published_posts(
    app: Application,
) -> laravel::Result<()> {
    create!(Post { title: "Rust tips", published: true }).await?;
    create!(Post { title: "Rust drafts", published: false }).await?;

    app.get("/posts?q=rust")
        .await
        .assert_ok()
        .assert_json(json!({ "data": [{ "title": "Rust tips" }] }));

    Ok(())
}
```

[声明了嵌入向量](#embedding-your-models)的模型即使在 `database` 引擎上也会在每次同步时调用你的嵌入器，因此这些测试会调用你的嵌入服务提供商。当某个测试不关心搜索功能时（例如测试文章编辑表单），请改在 `discard` 引擎上运行。`discard` 引擎不建立索引、不查找任何内容，也绝不会调用嵌入器。要为所有测试使用它，请更改 `src/testing.rs` 中的 `SEARCH_ENGINE` 覆盖设置：

```rust
// src/testing.rs
.with_envs([
    // ...
    ("SEARCH_ENGINE", "discard"),
])
```

<a name="testing-against-a-dedicated-engine"></a>
#### 针对专用引擎进行测试

特定引擎的行为（例如 Typesense 的拼写容错）只有在针对真实服务时才能体现出来。请将这些测试保留在单独的文件中（如 `tests/search_engines.rs`），并标记为 `#[ignore]`。使用 `with_envs` 覆盖 `SEARCH_ENGINE`，并设置专用的 `SEARCH_PREFIX`（如 `test_blog_`），以确保删除测试索引时绝不会波及你的开发索引：

```rust
// tests/search_engines.rs
use laravel::model::create;
use laravel::testing::prelude::*;

fn app_on_typesense() -> Application {
    app::testing::configure()
        .with_envs([
            ("SEARCH_ENGINE", "typesense"),
            ("SEARCH_PREFIX", "test_blog_"),
        ])
        .create()
}

#[laravel::test(app = app_on_typesense)]
#[ignore = "needs Typesense"]
async fn typesense_tolerates_typos(app: Application) -> laravel::Result<()> {
    app.command("search:index Post").await.assert_successful();
    let post = create!(Post { title: "Carbonara at home" }).await?;

    let found = Post::search("carbonra").keys().await;
    app.command("search:delete-index Post").await.assert_successful();

    assert_eq!(found?, [post.id]);

    Ok(())
}
```

要仅运行这一组测试，请传入 `--ignored`，并加上 `--test search_engines` 以仅运行该文件中的测试：

```shell
cargo test -- --ignored

cargo test --test search_engines -- --ignored
```

> [!NOTE]
> 在 MySQL 和 MariaDB 上，全文搜索无法看到在未提交事务中写入的行。由于使用 [`refresh_database`](testing.md#refreshing-the-database) 的测试会回滚而不提交，因此在 MySQL 或 MariaDB 上的测试找不到 `full_text` 匹配项。请在 PostgreSQL 上测试它们。
