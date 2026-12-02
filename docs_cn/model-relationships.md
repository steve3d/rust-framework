# 数据库：模型关联

- [简介](#introduction)
- [声明关联关系](#declaring-relationships)
    - [一对一与一对多](#has-one-and-has-many)
    - [反向归属（Belongs To）](#belongs-to)
    - [多对多（Belongs To Many）](#belongs-to-many)
    - [多中取一（Has One of Many）](#has-one-of-many)
    - [远程一对一与远程一对多](#has-many-through)
    - [带过滤条件的关联](#filtered-relationships)
- [查询关联模型](#querying-related-models)
- [按关联记录过滤](#filtering-by-related-rows)
    - [按关联记录数量过滤](#filtering-by-the-number-of-related-rows)
- [预加载（Eager Loading）](#eager-loading)
    - [嵌套预加载](#nested-eager-loading)
    - [约束预加载](#constraining-eager-loads)
    - [统计关联记录数](#counting-related-rows)
    - [求和、极值、平均值与存在性](#other-aggregate-functions)
    - [向已有模型加载关联](#loading-into-models-you-already-have)
    - [读取已加载的关联](#reading-loaded-relationships)
- [创建与更新关联模型](#creating-related-models)
- [附加与同步中间表记录](#attaching-and-syncing-join-rows)
- [定义中间表模型](#defining-join-row-models)
    - [访问中间表属性](#accessing-join-row-attributes)
    - [直接查询中间表记录](#querying-join-rows-directly)
    - [按中间表列过滤与排序](#filtering-by-join-row-columns)
    - [写入中间表列](#writing-join-row-columns)
- [多态关联](#polymorphic-relationships)
    - [声明多态关联](#declaring-polymorphic-relationships)
    - [加载多态关联](#loading-polymorphic-relationships)
    - [按关联指向的模型过滤](#filtering-polymorphic-relationships)
    - [写入多态关联](#writing-polymorphic-relationships)
    - [多对多多态关联](#many-to-many-polymorphic-relationships)
- [序列化关联](#serializing-relationships)

<a name="introduction"></a>
## 简介

数据库表之间往往彼此关联：一篇博客文章有一位作者和多条评论。模型关联让你只需在[模型](models.md)上声明一次这些连接，就能直接加载、过滤和创建关联模型，而无需手写繁琐的 Join 查询。

模型关联表现为模型结构体上标注了 `#[belongs_to]` 或 `#[has_many]` 等属性的字段。例如，下面的 `Post` 属于一位用户，并拥有多条评论：

```rust
// src/models/post.rs
use laravel::model::{BelongsTo, HasMany, model};
use laravel::time::Timestamp;

use crate::models::{Comment, User};

#[model]
pub struct Post {
    pub id: i64,
    pub user_id: i64,
    pub title: String,
    #[default]
    pub votes: i64,
    pub published_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,

    #[belongs_to]
    pub user: BelongsTo<User>,
    #[has_many]
    pub comments: HasMany<Comment>,
}
```

声明关联后，就可以在查询模型时进行预加载：

```rust
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::Post;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Page> {
    let post = Post::query()
        .with((Post::user, Post::comments))
        .find_or_fail(id)
        .await?;

    Ok(inertia::render("Posts/Show", props! { post }))
}
```

Laravel 绝不会在后台静默懒加载（Lazy Load）关联。你必须提前通过 `with` 加载所需关联（或者通过 `post.comments()` 等方法显式查询），从而从设计上杜绝意外的 N+1 查询问题。

<a name="declaring-relationships"></a>
## 声明关联关系

在模型字段上标注关联属性及对应的包装类型（例如 `#[belongs_to]` 搭配 `BelongsTo<User>`，`#[has_many]` 搭配 `HasMany<Comment>`）。关联字段并非数据库列，查询返回时默认处于未加载状态，直到你通过[预加载](#eager-loading)请求它们。

<a name="has-one-and-has-many"></a>
### 一对一与一对多

`#[has_many]` 关联将父模型连接到任意数量的子记录。例如，一位用户拥有多篇文章，每篇文章的 `user_id` 列存储了用户的主键。默认情况下，Laravel 期望子表上的外键名为父结构体蛇形命名加上 `_id`（`User` 对应 `user_id`，`BlogPost` 对应 `blog_post_id`）：

```rust
// src/models/user.rs
use laravel::auth::Authenticatable;
use laravel::model::{HasMany, model};

use crate::models::Post;

#[model]
#[derive(Authenticatable)]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    // 其他字段...

    #[has_many]
    pub posts: HasMany<Post>,
}
```

当每个父记录最多对应一条关联记录时（例如带有 `user_id` 列的 `Profile`），`#[has_one]` 遵循相同的命名约定。如果关联记录可能不存在，请务必用 `Option` 包裹目标类型（`HasOne<Option<Profile>>`），因为加载非可选的 `HasOne<Profile>` 在找不到记录时会报错：

```rust
#[has_one]
pub profile: HasOne<Option<Profile>>,
```

如果外键或父键使用了非默认列名，可以通过 `foreign_key` 和 `local_key` 覆盖。例如，下面的关联匹配 `author_email` 列等于用户 `email` 的文章：

```rust
#[has_many(foreign_key = "author_email", local_key = "email")]
pub authored_posts: HasMany<Post>,
```

<a name="belongs-to"></a>
### 反向归属（Belongs To）

`#[belongs_to]` 是 `#[has_one]` 和 `#[has_many]` 的反向关联，它将当前模型上的外键列关联到另一个模型的主键。按约定，Laravel 会在字段名后追加 `_id`，因此 `user` 读取 `user_id`：

```rust
use laravel::model::{BelongsTo, model};

use crate::models::User;

#[model]
pub struct Post {
    pub id: i64,
    pub user_id: i64,
    pub editor_id: Option<i64>,

    #[belongs_to]
    pub user: BelongsTo<User>,
    #[belongs_to]
    pub editor: BelongsTo<Option<User>>,
}
```

每当外键可空（如上面的 `editor_id`）或引用的记录可能不存在时，请使用 `BelongsTo<Option<User>>`，因为预加载非可选的 `BelongsTo<User>` 在父记录缺失时会返回错误。

如果表使用了非标准列名，请显式指定：`foreign_key` 是当前模型上的列，`owner_key` 是关联模型上被引用的列。下面将文章的 `author_email` 与用户的 `email` 关联：

```rust
#[belongs_to(foreign_key = "author_email", owner_key = "email")]
pub author: BelongsTo<User>,
```

<a name="belongs-to-many"></a>
### 多对多（Belongs To Many）

多对多关联通过中间连接表（Join Table）双向连接两个模型。例如，一篇文章可以有多个标签，每个标签也可以属于多篇文章：

```rust
// src/models/post.rs
use laravel::model::{BelongsToMany, model};

use crate::models::Tag;

#[model]
pub struct Post {
    pub id: i64,
    // ...

    #[belongs_to_many]
    pub tags: BelongsToMany<Tag>,
}
```

```rust
// src/models/tag.rs
use laravel::model::model;

#[model]
pub struct Tag {
    pub id: i64,
    pub name: String,
}
```

默认情况下，Laravel 将两个模型的蛇形命名按字母顺序用下划线拼接作为中间表名（因此 `Post` 和 `Tag` 使用 `post_tag`），并期望外键列名为各自模型名加上 `_id`（`post_id` 和 `tag_id`）。

在[迁移](migrations.md)中创建中间表，并为外键对添加唯一索引，防止同一标签被重复附加到同一篇文章上：

```rust
// database/migrations/2026_11_07_120000_create_post_tag_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("post_tag", |table| {
            table.foreign_id("post_id").constrained().cascade_on_delete();
            table.foreign_id("tag_id").constrained().cascade_on_delete();

            table.unique(["post_id", "tag_id"]);
        })
        .await
}
```

若要自定义中间表名或外键列名，请作为属性参数传入：

```rust
#[belongs_to_many(
    table = "role_user",
    foreign_join_key = "member_id",
    related_join_key = "role_id",
)]
pub roles: BelongsToMany<Role>,
```

<a name="has-one-of-many"></a>
### 多中取一（Has One of Many）

当模型拥有多条关联记录时，你常常希望方便地获取其中最突出的一条，例如用户的最新一笔订单。可以在 `#[has_many]` 关联旁边声明一个 `#[has_one(latest_of_many)]` 关联：

```rust
// src/models/user.rs
use laravel::model::{HasMany, HasOne, model};

use crate::models::Order;

#[model]
pub struct User {
    pub id: i64,
    // ...

    #[has_many]
    pub orders: HasMany<Order>,
    #[has_one(latest_of_many)]
    pub latest_order: HasOne<Option<Order>>,
}
```

`latest_of_many` 选择主键最大的订单，而 `oldest_of_many` 选择主键最小的订单。除非确保每位用户都一定有订单，否则请将字段声明为 `HasOne<Option<Order>>`。

若要按时间戳或其他列排序而非主键，请将该列传给 `latest_of_many` 或 `oldest_of_many`：

```rust
#[has_one(latest_of_many = Order::placed_at)]
pub latest_order: HasOne<Option<Order>>,
```

若要按某列的最大值或最小值挑选记录（例如用户金额最大的一笔订单），请使用 `of_many` 搭配 `max` 或 `min`：

```rust
#[has_one(of_many(Order::price, max))]
pub largest_order: HasOne<Option<Order>>,
```

当存在并列值时，`max` 和 `latest_of_many` 取主键较大者，`min` 和 `oldest_of_many` 取主键较小者。排序列为 `NULL` 的行会被排除。`#[morph_one]` 和 `#[has_one_through]` 支持相同的选项，如 `#[morph_one(Image::imageable, latest_of_many)]`。

“多中取一”关联在 `with`、`with_count` 和 `has_where` 中的表现与其他 `#[has_one]` 完全一致。条件仅作用于被选出的那一条记录，因此下面的查询找出的是“最新一笔订单处于待处理状态”的用户，而不是“拥有任意待处理订单”的用户：

```rust
use crate::models::{Order, User};

let waiting = User::query()
    .has_where(User::latest_order, Order::status.eq("pending"))
    .with(User::latest_order)
    .get()
    .await?;
```

[约束预加载](#constraining-eager-loads)同样是在选出记录之后才应用的：`User::latest_order.query(|orders| orders.filter(..))` 会先选出最新订单，仅当它满足过滤条件时才加载它。如果你希望在满足条件的记录中选出最新的一条（例如“最新一笔已支付订单”），请在关联属性上直接声明 [`filter`](#filtered-relationships)，这样过滤会在筛选之前执行。

<a name="has-many-through"></a>
### 远程一对一与远程一对多

远程（Through）关联通过中间模型访问更深层的关联记录。例如，假设一个项目（`Project`）有多个环境（`Environment`），每个环境有多次部署（`Deployment`）。即使 `deployments` 表没有直接引用 `projects` 表，项目依然可以通过环境查询其所有部署：

```rust
// src/models/project.rs
use laravel::model::{HasMany, HasManyThrough, model};

use crate::models::{Deployment, Environment};

#[model]
pub struct Project {
    pub id: i64,
    pub name: String,

    #[has_many]
    pub environments: HasMany<Environment>,
    #[has_many_through(Project::environments, Environment::deployments)]
    pub deployments: HasManyThrough<Deployment>,
}
```

```rust
// src/models/environment.rs
use laravel::model::{HasMany, model};

use crate::models::Deployment;

#[model]
pub struct Environment {
    pub id: i64,
    pub project_id: i64,
    pub name: String,

    #[has_many]
    pub deployments: HasMany<Deployment>,
}
```

`#[has_many_through]` 引用两个已有的关联：父模型到中间模型的关联，以及中间模型到目标模型的关联。这两步都可以是 `#[has_one]`、`#[has_many]`、`#[morph_one]` 或 `#[morph_many]`（不包括[多中取一](#has-one-of-many)关联）。由于键名直接继承自这两个关联，远程关联属性无需额外指定键选项。

当最多只存在一条远程关联记录时（例如通过技师的汽车找到车主），`#[has_one_through]` 遵循完全相同的模式：

```rust
#[has_one]
pub car: HasOne<Option<Car>>,
#[has_one_through(Mechanic::car, Car::owner)]
pub car_owner: HasOneThrough<Option<Owner>>,
```

若要通过中间模型从多条记录中挑选一条（例如项目在所有环境中的最新一次部署），请将 [`latest_of_many`](#has-one-of-many) 选项直接放在 `#[has_one_through]` 上，而不要把一个 `latest_of_many` 关联作为第二步：

```rust
#[has_one_through(
    Project::environments,
    Environment::deployments,
    latest_of_many,
)]
pub latest_deployment: HasOneThrough<Option<Deployment>>,
```

远程关联的查询和预加载方式与 `#[has_many]` 或 `#[has_one]` 相同：`project.deployments` 读取已加载的部署，`project.deployments()` 构建查询，`Project::deployments` 可用于 `with`、`has` 和 `with_count`。由于查询连接了中间表，你还可以直接按中间表的列进行过滤（例如只获取 `production` 环境的部署）：

```rust
let deployments = project
    .deployments()
    .filter(Environment::name.eq("production"))
    .get()
    .await?;
```

远程关联是只读的，因为它无法确定新创建的部署应该归属于哪个中间环境。请改为通过具体的环境创建部署，如 `create!(environment.deployments() { .. })`。尝试通过 `project.deployments()` 创建会在插入前直接失败，并返回指明 `Environment::deployments` 的错误。

<a name="filtered-relationships"></a>
### 带过滤条件的关联

有时你希望定义一个只暴露部分关联记录的命名关联，例如用户已发布的文章或管理员角色。只需在关联属性中传入 `filter` 条件（与未过滤的关联并存）：

```rust
// src/models/user.rs
use laravel::model::{HasMany, model};

use crate::models::Post;

#[model]
pub struct User {
    pub id: i64,
    // ...

    #[has_many]
    pub posts: HasMany<Post>,
    #[has_many(filter = !Post::published_at.is_null())]
    pub published_posts: HasMany<Post>,
}
```

带过滤条件的关联表现与普通 `#[has_many]` 完全一致：`user.published_posts()`、`with`、`with_count`、`has`、`has_where` 和 `doesnt_have_where` 都会自动将范围限定在匹配的行内。例如，下面的查询获取所有至少有一篇已发布文章的用户及其已发布文章：

```rust
use crate::models::User;

let authors = User::query()
    .has(User::published_posts)
    .with(User::published_posts)
    .get()
    .await?;
```

`filter` 表达式像 `query().filter(...)` 一样使用强类型列，因此列名和值类型均在编译期校验。你可以用 `&` 组合多个条件，或调用[作用域（Scope）](models.md#scopes)（如 `filter = Post::published()`）。除 `#[morph_to]` 外的所有关联属性均支持 `filter`。

#### 过滤中间表列

在 `#[belongs_to_many]` 上，`filter` 还可以约束[中间表模型](#defining-join-row-models)的列。例如，下面的关联仅返回用户在 `role_user` 表中 `level = "admin"` 的角色：

```rust
#[belongs_to_many(filter = Membership::level.eq("admin"))]
pub admin_roles: BelongsToMany<Role, Membership>,
```

#### 通过带过滤条件的关联创建和更新

当你通过带过滤条件的关联创建记录时，Laravel 会自动填充所有使用 `eq` 约束的列，确保新插入的行满足过滤条件：

```rust
use laravel::model::create;

// 自动将 `approved` 设为 `true`...
let comment = create!(post.approved_comments() { body: "Thanks!" }).await?;

// 自动将中间表的 `level` 设为 `"admin"`...
user.admin_roles().attach(&role).await?;
```

非等值过滤条件（如 `!Post::published_at.is_null()`）不会自动填充，因此通过 `user.published_posts()` 创建的文章除非你手动设置 `published_at`，否则仍将是草稿。

在带过滤条件的 `#[belongs_to_many]` 关联上，写入方法（`detach`、`sync`、`toggle` 和 `update_join_row`）仅影响匹配该过滤条件的中间表行，不会触碰其他角色：

```rust
// 仅替换用户的管理员角色，保留非管理员角色不变...
user.admin_roles().sync(&input.role_ids).await?;
```

由于每个用户对每个角色在 `role_user` 中只有一行记录，对用户已持有的其他级别角色调用 `attach` 会违反唯一索引。若要提升现有成员的级别，请通过未过滤的关联更新中间表行：

```rust
use laravel::model::joined;

user.roles()
    .update_join_row(&role, joined!(Membership { level: "admin" }))
    .await?;
```

#### 将过滤条件与其他关联组合

你可以将 `filter` 与[多中取一](#has-one-of-many)以及[远程关联](#has-many-through)组合使用：

```rust
// 选出最新一篇已发布的文章...
#[has_one(latest_of_many, filter = !Post::published_at.is_null())]
pub latest_published_post: HasOne<Option<Post>>,

// 仅获取用户已发布文章上的评论...
#[has_many_through(User::published_posts, Post::comments)]
pub published_comments: HasManyThrough<Comment>,
```

通过带过滤条件的关联作用域解析的[嵌套路由绑定](models.md#nested-models)同样只会匹配符合过滤条件的记录。

<a name="querying-related-models"></a>
## 查询关联模型

像调用方法一样调用关联字段，会返回一个已限定到该父模型的查询构造器。例如，`user.posts()` 返回一个限定为该用户文章的 `db::Builder<Post>`，支持[查询构造器](queries.md)的所有子句。下面这个处理器按从新到旧的顺序返回当前登录用户的草稿：

```rust
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn drafts(
    Authenticated(user): Authenticated<User>,
) -> laravel::Result<Json<Vec<Post>>> {
    let drafts = user
        .posts()
        .filter(Post::published_at.is_null())
        .order_by(Post::created_at.desc())
        .get()
        .await?;

    Ok(Json(drafts))
}
```

统计和删除关联记录也遵循相同模式：

```rust
let count = user.posts().count().await?;

user.posts().filter(Post::votes.lt(-10)).delete().await?;
```

由于 Laravel 会将每次 `filter` 调用包裹在各自独立的括号中，在内部用 `|` 组合条件依然不会越过该用户的范围限制：`user.posts().filter(Post::votes.gt(100) | Post::title.eq("Hello"))` 绝不会匹配其他用户的文章。

在 `#[belongs_to_many]` 关联上，调用方法会返回 `model::ManyToMany`，它既暴露了[中间表写入方法](#attaching-and-syncing-join-rows)，也提供了 `get()` 和 `count()` 等快捷方法。若要链式调用 `filter` 或 `order_by` 等更多查询子句，请先调用 `query()`：

```rust
let post = Post::find_or_fail(1).await?;

let tags = post.tags().query().order_by(Tag::name).get().await?;
```

<a name="filtering-by-related-rows"></a>
## 按关联记录过滤

你可以使用 `has`、`has_where`、`doesnt_have` 和 `doesnt_have_where`，根据是否存在关联记录来过滤模型查询：

```rust
use crate::models::{Post, User};

let authors = User::query()
    .has(User::posts)
    .get()
    .await?;

let popular = User::query()
    .has_where(User::posts, Post::votes.gt(10))
    .get()
    .await?;

let lurkers = User::query()
    .doesnt_have(User::posts)
    .get()
    .await?;

let unrecognized = User::query()
    .doesnt_have_where(User::posts, Post::votes.gt(10))
    .get()
    .await?;
```

`User::posts.exists()` 会生成相同的检查条件（作为一个可组合的 `db::Condition`），使你可以用 `|`、`&` 和 `!` 组合它，或嵌套在 `has_where` 中。例如，下面分别查询“发表过文章或拥有 `@laravel.com` 邮箱的用户”，以及“至少有一篇带评论文章的用户”：

```rust
let users = User::query()
    .filter(User::posts.exists() | User::email.ends_with("@laravel.com"))
    .get()
    .await?;

let commented = User::query()
    .has_where(User::posts, Post::comments.exists())
    .get()
    .await?;
```

`exists_where` 构造了 `has_where` 的条件形式，方便你与 `|` 或其他过滤条件组合。例如，查询“拥有超过 10 票文章或拥有 `@laravel.com` 邮箱的用户”：

```rust
let users = User::query()
    .filter(
        User::posts.exists_where(Post::votes.gt(10))
            | User::email.ends_with("@laravel.com"),
    )
    .get()
    .await?;
```

<a name="filtering-by-the-number-of-related-rows"></a>
### 按关联记录数量过滤

当仅检查“是否存在”还不够时（例如列出至少发表过三篇文章的作者排行榜），可以使用 `User::posts.count()` 并与数字比较：

```rust
use crate::models::{Post, User};

let prolific = User::query()
    .filter(User::posts.count().ge(3))
    .get()
    .await?;
```

若要仅统计满足特定条件的关联记录数量，请使用 `count_where`。例如，查找至少有三篇点赞超过 10 的文章的用户：

```rust
let popular = User::query()
    .filter(User::posts.count_where(Post::votes.gt(10)).ge(3))
    .get()
    .await?;
```

由于数量比较返回标准的 `db::Condition`，你可以将其与 `|` 组合或嵌套在 `has_where` 中。下面分别查询“恰好有一篇文章或拥有 `@laravel.com` 邮箱的用户”，以及“拥有至少五条评论的文章的用户”：

```rust
let users = User::query()
    .filter(User::posts.count().eq(1) | User::email.ends_with("@laravel.com"))
    .get()
    .await?;

let discussed = User::query()
    .has_where(User::posts, Post::comments.count().ge(5))
    .get()
    .await?;
```

你还可以将关联数量传给 `order_by`，按关联记录数排序。例如，获取发文数最多的十位用户：

```rust
let busiest = User::query()
    .order_by(User::posts.count().desc())
    .limit(10)
    .get()
    .await?;
```

关联数量支持与整数配合使用 `eq`、`ne`、`lt`、`le`、`gt`、`ge` 和 `between`。

<a name="eager-loading"></a>
## 预加载（Eager Loading）

假设你要列出 25 篇文章以及每篇文章的作者姓名。如果在循环中逐篇查询作者，就会执行 26 次查询（1 次查文章，25 次查作者）。预加载（Eager Loading）能将其缩减为 2 次查询。只需将关联传给 `with`，即可为查询返回的每个模型一次性加载该关联：

```rust
use crate::models::Post;

let posts = Post::query().with(Post::user).get().await?;

for post in &posts {
    println!("{} by {}", post.title, post.user.name);
}
```

Laravel 会先执行 `posts` 查询，然后执行单次查询拉取所有被引用的用户，并自动填充每篇文章的 `user` 字段。若要一次预加载多个关联，请以元组形式传入（每个关联执行一次查询）：

```rust
let posts = Post::query()
    .with((Post::user, Post::comments))
    .get()
    .await?;
```

<a name="nested-eager-loading"></a>
### 嵌套预加载

若要预加载关联模型的关联，可以在关联描述符上链式调用 `with`。例如，加载每位用户的文章，以及每篇文章的评论和标签：

```rust
use crate::models::{Post, User};

let users = User::query()
    .with(User::posts.with((Post::comments, Post::tags)))
    .get()
    .await?;
```

<a name="constraining-eager-loads"></a>
### 约束预加载

若要在预加载时对关联记录进行过滤、排序或限制数量，请向关联的 `query` 方法传入一个闭包。例如，加载每位用户最新发布的 3 篇文章：

```rust
use crate::models::{Post, User};

let users = User::query()
    .with(User::posts.query(|posts| {
        posts
            .filter(!Post::published_at.is_null())
            .order_by(Post::published_at.desc())
            .limit(3)
    }))
    .get()
    .await?;
```

预加载内部的 `limit` 和 `offset` 是针对每个父记录独立生效的，而不是全局生效，因此每位用户都会得到最多 3 篇文章。限制预加载数量时请务必加上 `order_by`，以确保结果具有确定性。

你可以按任意顺序链式调用 `with` 和 `query`，并在多个层级上嵌套约束。例如，加载每位用户最新发布的 3 篇文章，以及这些文章上已审核通过的评论：

```rust
use crate::models::{Comment, Post, User};

let users = User::query()
    .with(
        User::posts
            .query(|posts| {
                posts
                    .filter(!Post::published_at.is_null())
                    .order_by(Post::published_at.desc())
                    .limit(3)
            })
            .with(Post::comments.query(|comments| {
                comments.filter(Comment::approved.eq(true))
            })),
    )
    .get()
    .await?;
```

<a name="counting-related-rows"></a>
### 统计关联记录数

若想在不加载关联记录本身的情况下获取关联记录数量，请在查询上调用 `with_count`，然后通过关联字段上的 `count()` 读取结果：

```rust
use crate::models::Post;

let posts = Post::query().with_count(Post::comments).get().await?;

for post in &posts {
    println!("{} has {} comments", post.title, post.comments.count());
}
```

传入带约束的关联可以只统计符合条件的记录数。例如，统计每篇文章已审核通过的评论数：

```rust
use crate::models::{Comment, Post};

let posts = Post::query()
    .with_count(Post::comments.query(|comments| {
        comments.filter(Comment::approved.eq(true))
    }))
    .get()
    .await?;
```

<a name="other-aggregate-functions"></a>
### 求和、极值、平均值与存在性

除了计数之外，Laravel 还可以在不加载关联行的情况下计算关联模型列的总和、平均值、最小值和最大值。例如，作者名录可以通过调用 `with_sum`、`with_max`、`with_min` 或 `with_avg` 获取每位用户的文章总票数和最近发布时间，并在关联字段上调用同名方法读取：

```rust
use laravel::time::Timestamp;

use crate::models::{Post, User};

let users = User::query()
    .with_sum(User::posts, Post::votes)
    .with_max(User::posts, Post::published_at)
    .get()
    .await?;

for user in &users {
    let votes: i64 = user.posts.sum(Post::votes);
    let latest: Option<Timestamp> = user.posts.max(Post::published_at);
}
```

返回值类型取决于聚合函数与列类型：

| 方法 | 适用列 | 返回类型 |
| --- | --- | --- |
| `sum(column)` | 数值列 | 整数为 `i64`，浮点数为 `f64`，小数为 `Decimal`（无关联行时为 `0`） |
| `avg(column)` | 数值列 | `Option<f64>` |
| `max(column)`, `min(column)` | 数字、文本、日期和时间 | `Option<T>`（`T` 为列内部类型） |

使用 `with_exists` 检查是否存在任何关联行，并通过 `exists()` 读取布尔结果。与 `with_count` 一样，它支持传入单个关联或元组：

```rust
let users = User::query()
    .with_exists((User::posts, User::profile))
    .get()
    .await?;

let writers = users
    .iter()
    .filter(|user| user.posts.exists())
    .count();
```

带约束的关联同样适用于所有聚合方法，你还可以对[中间表列](#defining-join-row-models)进行聚合（例如 `with_max(User::roles, Membership::expires_at)`）。单个关联字段可以同时保存多个聚合计算结果（例如同时调用 `with_count(User::posts)` 和 `with_sum(User::posts, Post::votes)`）。

由于模型查询会填充模型的所有列，模型查询构造器不提供 `select` 或 `add_select`。上述关联聚合方法覆盖了绝大多数汇总视图需求；如需任意自定义列投影，请使用 [`db::table`](queries.md#retrieving-rows) 查询到派生了 `db::FromRow` 的结构体中。

<a name="loading-into-models-you-already-have"></a>
### 向已有模型加载关联

当你手头已经持有一个模型（例如通过[路由模型绑定](models.md#route-model-binding)注入的模型）或一个模型 `Vec` 时，可以传入 `with` 所支持的任意关联或元组调用 `load`：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::{Post, User};

pub async fn show(mut user: User) -> laravel::Result<Page> {
    user.load(User::posts.with(Post::comments)).await?;

    Ok(inertia::render("Users/Show", props! { user }))
}
```

```rust
let mut users = User::all().await?;

users.load((User::posts, User::profile)).await?;
```

你同样可以使用 `.query(..)` 约束 `load`，用法与[约束预加载](#constraining-eager-loads)一致：

```rust
user.load(User::posts.query(|posts| {
    posts
        .filter(Post::published_at.is_not_null())
        .order_by(Post::published_at.desc())
        .limit(5)
}))
.await?;
```

`load` 始终会执行查询并替换掉先前加载的值。当部分模型可能已经加载了某个关联时，请改用 `load_missing`。例如，如果一个辅助函数需要渲染文章及其作者，而部分调用方已经预加载了 `Post::user`，`load_missing` 只会查询缺失作者的文章；如果所有文章都已经加载了作者，则完全跳过查询：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn render_feed(mut posts: Vec<Post>) -> laravel::Result<Page> {
    posts.load_missing(Post::user).await?;

    Ok(inertia::render("Posts/Feed", props! { posts }))
}
```

嵌套关联在每一层也会自动跳过已加载的关联。下面的代码为尚未加载文章的用户加载文章，然后为所有缺少评论的文章（包括之前已经加载好的文章）加载评论：

```rust
users.load_missing(User::posts.with(Post::comments)).await?;
```

#### 加载计数与聚合

`load_count` 用于在已有模型上统计关联行数，对应查询上的 `with_count`。`load_exists`、`load_sum`、`load_max`、`load_min` 和 `load_avg` 同样适用于单个模型和 `Vec` 切片。下面这个处理器展示通过路由模型绑定获取的用户及其文章数和总票数：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::{Post, User};

pub async fn show(mut user: User) -> laravel::Result<Page> {
    user.load_count(User::posts).await?;
    user.load_sum(User::posts, Post::votes).await?;

    Ok(inertia::render("Users/Show", props! { user }))
}
```

你也可以在已经加载好的关联字段上调用这些加载器，例如在加载用户的文章后统计每篇文章的评论数：

```rust
user.load(User::posts).await?;
user.posts.load_count(Post::comments).await?;
```

通过 [`with_count`](#counting-related-rows) 获取了计数并不会将关联本身标记为已加载，因此 `load_missing` 仍会去加载关联模型。传给 `load_missing` 的约束仅作用于尚未加载该关联的模型；已经持有加载结果的模型会保持原样，除非你显式调用 `load`。

<a name="reading-loaded-relationships"></a>
### 读取已加载的关联

一旦加载完成，关联字段会自动解引用为底层值（`BelongsTo<User>` 解引用为 `User`，`HasMany<Comment>` 解引用为 `&[Comment]`）：

```rust
let post = Post::query().with((Post::user, Post::comments)).find_or_fail(1).await?;

let author = &post.user.name;
let count = post.comments.len();

for comment in &post.comments {
    // ...
}
```

访问尚未加载的关联会触发 panic，并在消息中指出缺少哪项预加载：

```text
Post::comments isn't loaded; add `.with(Post::comments)` to the query
```

当无法确定某个关联是否已加载时，可以调用 `is_loaded()` 检查，或使用 `try_loaded()` 安全读取（返回 `Option<&T>` 而不会 panic）：

```rust
if post.user.is_loaded() {
    println!("Author: {}", post.user.name);
}

if let Some(comments) = post.comments.try_loaded() {
    println!("{} comments loaded", comments.len());
}
```

如果你已经加载了关联（而不是调用 `with_count` 或 `with_exists`），`post.comments.count()` 和 `post.comments.exists()` 依然可以通过检查内存中的已加载记录正常工作。如果读取了尚未请求的聚合值（如 `sum`、`max`、`min` 或 `avg`），则会触发 panic 并提示需要添加的调用，例如 ``add `.with_max(User::posts, Post::votes)` to the query``。

<a name="creating-related-models"></a>
## 创建与更新关联模型

若要插入隶属于现有父模型的子记录，请将父模型的关联查询传给 `create!`，Laravel 会自动填充外键（`post_id`）：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn store(
    post: Post,
    Authenticated(user): Authenticated<User>,
) -> laravel::Result<Redirect> {
    create!(post.comments() { body: "First!", user: &user }).await?;

    Ok(Redirect::back())
}
```

关联创建同样支持[填充结构体](models.md#fill-structs)（`create!(post.comments() { ..input })`）或记录列表：

```rust
let comments = create!([
    post.comments() { body: "One", user: &user },
    post.comments() { body: "Two", user: &user },
])
.await?;
```

在 `#[belongs_to_many]` 关联上，`create!` 会同时插入新的关联模型以及中间表中的关联记录：

```rust
let tag = create!(post.tags() { name: "Rust" }).await?;
```

如果需要动态构建插入，可以调用 `post.comments().create()` 获取预填充的创建构建器，或调用 `create_many` 在单个事务中批量插入多个构建器或填充结构体：

```rust
let comment = post
    .comments()
    .create()
    .body("Nice post!")
    .user(&user)
    .await?;

let tags = post
    .tags()
    .create_many([
        Tag::create().name("Rust"),
        Tag::create().name("Laravel"),
    ])
    .await?;
```

你还可以通过在 `create!` 的关联字段中嵌套结构体字面量，在单次调用中一并插入父模型及其关联模型。所有插入都在同一个事务中执行，并会在内存中自动填充关联：

```rust
let post = create!(Post {
    title: "Hello",
    user: User {
        name: "Abigail",
        email: "abigail@laravel.com",
        password: "secret",
    },
})
.await?;
```

关于嵌套和批量创建的更多信息，请参阅[一并创建关联模型](models.md#creating-related-models-together)。

若要将 `#[belongs_to]` 关联重新指向另一个父模型（例如将文章过户给另一位作者），只需在 `update!` 中赋值新的父模型：

```rust
use laravel::model::update;

update!(post { user: &user }).await?;
```

Laravel 会更新数据库中的 `user_id` 并同步刷新内存中的 `post.user`，无需再次查询即可立即读取。

<a name="attaching-and-syncing-join-rows"></a>
## 附加与同步中间表记录

与外键直接存放在子表的一对多关联不同，多对多关联将关联关系存放在中间连接表中（例如连接 `posts` 和 `tags` 的 `post_tag`）。你无需手动在中间表中增删行，Laravel 直接在 `#[belongs_to_many]` 关联上提供了附加、解除、同步、切换和更新中间表行的辅助方法。

若要将一个或多个关联记录链接到模型，请将模型、主键，或两者的数组、`Vec`、切片传给 `attach`：

```rust
post.tags().attach(&rust).await?;
post.tags().attach([&rust, &release]).await?;
post.tags().attach([1, 2]).await?;
```

若要移除中间表中的链接而不删除关联模型本身，请调用 `detach`。它接收与 `attach` 相同的参数，并返回移除的中间表行数：

```rust
post.tags().detach(&release).await?;
post.tags().detach([1, 2]).await?;
```

当表单提交了模型应当拥有的完整关联集合时（例如编辑文章时选中的标签列表），请使用 `sync`。它会自动附加尚未链接的 ID，并解除列表中未包含的已有链接：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[laravel::input]
#[validate(anyone)]
pub struct PostTags {
    pub tag_ids: Vec<i64>,
}

pub async fn update(post: Post, Valid(input): Valid<PostTags>) -> laravel::Result<Redirect> {
    post.tags().sync(&input.tag_ids).await?;

    Ok(Redirect::back())
}
```

如果想翻转一组记录的链接状态（已链接的解除，未链接的附加），请调用 `toggle`：

```rust
post.tags().toggle([&rust, &release]).await?;
```

`sync` 和 `toggle` 均返回一个 `model::SyncChanges` 结构体，列出了 `attached`、`detached` 和 `updated` 的键：

```rust
let changes = post.tags().sync([2, 3]).await?;

if !changes.attached.is_empty() {
    // 通知关注者新标签...
}
```

若要在建立链接时一并设置中间表的额外列，请将每个模型或键与 `db::values!` 配对传入。`attach` 和 `toggle` 会在新插入的行上写入这些列，而 `sync` 还会同时更新所有保留行上的这些列：

```rust
use laravel::db;

post.tags()
    .attach((&rust, db::values! { pinned: true }))
    .await?;

post.tags()
    .sync([
        (&release, db::values! { pinned: true }),
        (&rust, db::values! { pinned: false }),
    ])
    .await?;
```

若要在不附加或解除任何记录的情况下更新现有中间表行的额外列，请调用 `update_join_row`：

```rust
post.tags()
    .update_join_row(&rust, db::values! { pinned: true })
    .await?;
```

如果希望在读取关联模型时一并读回这些额外列，并让编译器检查列名和类型，请将它们定义在[中间表模型](#defining-join-row-models)中。

<a name="defining-join-row-models"></a>
## 定义中间表模型

中间表往往不仅包含两个外键。例如，用户在 `role_user` 表上的角色可能有一个 `expires_at` 过期时间列。若要在加载关联模型的同时读取这些额外的中间表列，请定义一个标注了 `#[join_row]` 的结构体，为每一列声明对应字段：

```rust
// src/models/membership.rs
use laravel::model::join_row;
use laravel::time::Timestamp;

#[join_row(table = "role_user")]
pub struct Membership {
    pub level: String,
    pub expires_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
```

只需列出你关心的中间表列即可。按约定，表名为结构体的蛇形命名（如 `RoleUser` 对应 `role_user`）；使用 `#[join_row(table = "..")]` 可指定其他表名。字段类型、`#[column("..")]`、`#[default]` 以及 `created_at` / `updated_at` 时间戳的用法与普通模型字段完全相同，且 `#[join_row]` 会自动派生 `Clone`、`Debug` 和 `Serialize`，使中间表属性能够[在 `join` 键下序列化](#serializing-relationships)。

在模型上定义关联时，将中间表结构体作为第二个类型参数传入关联双方的字段类型中（关联会自动从中间表结构体继承表名）：

```rust
// src/models/user.rs
use laravel::model::{BelongsToMany, model};

use crate::models::{Membership, Role};

#[model]
pub struct User {
    pub id: i64,
    // ...

    #[belongs_to_many]
    pub roles: BelongsToMany<Role, Membership>,
}
```

```rust
// src/models/role.rs
#[model]
pub struct Role {
    pub id: i64,
    pub name: String,

    #[belongs_to_many]
    pub users: BelongsToMany<User, Membership>,
}
```

<a name="accessing-join-row-attributes"></a>
### 访问中间表属性

预加载后，`user.roles` 中的每一项都是 `model::Joined<Role, Membership>`，它会自动解引用为 `Role`，并通过 `.join` 暴露中间表属性：

```rust
pub async fn show(mut user: User) -> laravel::Result<Page> {
    user.load(User::roles).await?;

    let admin_until = user
        .roles
        .iter()
        .find(|role| role.name == "admin")
        .and_then(|role| role.join.expires_at);

    Ok(inertia::render("Users/Show", props! { user, admin_until }))
}
```

由于 `Joined<Role, Membership>` 解引用为 `Role`，角色自身的字段和方法可以直接调用，`&Joined<Role, Membership>` 可以直接传给任何期望 `&Role` 的地方，关联写入方法也直接接受它：

```rust
let role = &user.roles[0];

println!("{} ({})", role.name, role.join.level);

audit_role(role); // 接收 `&Role`

user.roles().detach(role).await?;
```

<a name="querying-join-rows-directly"></a>
### 直接查询中间表记录

如果希望直接查询用户的角色及其对应的中间表行而不必填充到 `user` 上（例如对长列表进行分页），可以在关联上调用 `joined()`，用 `query` 链式添加可选子句，最后调用 `get`、`first`、`paginate`、`simple_paginate` 或 `cursor`。例如，按成员关系创建时间分页查询用户的角色，每页 15 条，返回配对好的 `Role` 与 `Membership`：

```rust
let roles = user
    .roles()
    .joined()
    .query(|roles| roles.order_by(Membership::created_at.desc()))
    .paginate(15)
    .await?;
```

`find` 和 `find_or_fail` 可按主键获取单个已关联的模型及其中间表行；若记录之间未建立链接，`find` 返回 `None`：

```rust
let expires_at = user
    .roles()
    .joined()
    .find(2)
    .await?
    .and_then(|role| role.join.expires_at);
```

直接调用 `user.roles().get()` 仍像往常一样返回不含中间表行的普通 `Role` 模型。

<a name="filtering-by-join-row-columns"></a>
### 按中间表列过滤与排序

`#[join_row]` 会生成强类型列常量（如 `Membership::expires_at`），可用于任何连接了该中间表的查询：关联查询、约束预加载、`has_where`、`doesnt_have_where` 和 `with_count`。你还可以直接在中间表结构体上定义可复用的查询作用域和实例方法：

```rust
use laravel::db::Condition;

impl Membership {
    /// 尚未过期的成员关系...
    pub fn current() -> Condition {
        Membership::expires_at.is_null() | Membership::expires_at.gt(laravel::now())
    }

    /// 该成员关系是否尚未过期...
    pub fn is_current(&self) -> bool {
        self.expires_at
            .is_none_or(|expires_at| expires_at > laravel::now().timestamp())
    }
}

// 按最新顺序加载用户的有效角色...
let user = User::query()
    .with(User::roles.query(|roles| {
        roles
            .filter(Membership::current())
            .order_by(Membership::created_at.desc())
    }))
    .find_or_fail(1)
    .await?;

// 查找拥有有效管理员角色的用户...
let admins = User::query()
    .has_where(User::roles, Role::name.eq("admin") & Membership::current())
    .get()
    .await?;

// 查找没有任何有效角色的用户...
let lapsed = User::query()
    .doesnt_have_where(User::roles, Membership::current())
    .get()
    .await?;
```

一旦 `user.roles` 加载完成，就可以使用 `is_current` 在内存中筛选已过期的角色：

```rust
let expired: Vec<&str> = user
    .roles
    .iter()
    .filter(|role| !role.join.is_current())
    .map(|role| role.name.as_str())
    .collect();
```

若要在不加载用户所有角色的情况下检查用户是否持有某个有效角色（例如在授权策略中），只需过滤关联查询并调用 `exists`：

```rust
let is_admin = user
    .roles()
    .query()
    .filter(Role::name.eq("admin") & Membership::current())
    .exists()
    .await?;
```

`latest`、`oldest`、`pluck` 和 `value` 同样支持传入中间表列：

```rust
let newest: Vec<String> = user
    .roles()
    .query()
    .latest(Membership::created_at)
    .pluck(Role::name)
    .await?;
```

<a name="writing-join-row-columns"></a>
### 写入中间表列

要在 `attach`、`sync`、`toggle` 或 `update_join_row` 中以编译期类型检查的方式填充中间表列，请将关联模型与 `joined!` 配对传入（同样支持标准 Rust 字段简写）：

```rust
use laravel::model::joined;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct GrantRole {
    pub level: String,
}

pub async fn grant(
    user: User,
    role: Role,
    Valid(GrantRole { level }): Valid<GrantRole>,
) -> laravel::Result<Redirect> {
    user.roles()
        .attach((
            &role,
            joined!(Membership {
                level,
                expires_at: laravel::now().plus(30.days()),
            }),
        ))
        .await?;

    Ok(Redirect::back())
}
```

#### 同步与更新中间表行

向 `sync` 传入配对数组，或向 `update_join_row` 传入关联模型和 `joined!` 值：

```rust
user.roles()
    .sync([
        (1, joined!(Membership { level: "owner", expires_at: None })),
        (
            2,
            joined!(Membership {
                level: "member",
                expires_at: laravel::now().plus(7.days()),
            }),
        ),
    ])
    .await?;

user.roles()
    .update_join_row(&role, joined!(Membership { expires_at: None }))
    .await?;
```

当同步带有中间表值的动态角色列表时，先将配对收集到 `Vec` 中再传给 `sync`：

```rust
let memberships: Vec<_> = input
    .roles
    .into_iter()
    .map(|role| {
        (
            role.id,
            joined!(Membership {
                level: role.level,
                expires_at: role.expires_at,
            }),
        )
    })
    .collect();

user.roles().sync(memberships).await?;
```

#### 使用填充结构体进行部分更新

对于 `PATCH` 表单等部分更新场景，可以定义一个指向中间表的[填充结构体](models.md#fill-structs)并使用 [`Sometimes`](models.md#updating-only-the-fields-a-request-sends) 字段，然后在 `joined!` 末尾展开 `..input`，未提交的字段将保持原有值：

```rust
use laravel::prelude::*;
use laravel::validation::Sometimes;

#[laravel::input(fills = Membership)]
#[validate(anyone)]
pub struct EditMembership {
    pub level: Sometimes<String>,
    pub expires_at: Sometimes<Option<Timestamp>>,
}

pub async fn update(
    user: User,
    role: Role,
    Valid(input): Valid<EditMembership>,
) -> laravel::Result<Redirect> {
    user.roles().update_join_row(&role, joined!(Membership { ..input })).await?;

    Ok(Redirect::back())
}
```

#### 动态构建中间表值

当需要写入的中间表列取决于运行时逻辑时，可调用 `Membership::values()` 获取带有列 setter 和 `.fill(input)` 的流畅构建器，它可以传给任何接受 `joined!` 的方法：

```rust
let mut values = Membership::values().fill(input);

if role.name == "admin" {
    values = values.expires_at(laravel::now().plus(30.days()));
}

user.roles().update_join_row(&role, values).await?;
```

#### 在事务中创建并附加

若要在单个原子操作中创建新角色并附带中间表列将其关联，请将两次写入包裹在[事务](database.md#transactions)中：

```rust
use laravel::db;
use laravel::model::create;

let role = db::transaction(async |_| {
    let role = create!(Role { name: "Billing" }).await?;

    user.roles().attach((&role, joined!(Membership { level: "owner" }))).await?;

    Ok(role)
})
.await?;
```

<a name="polymorphic-relationships"></a>
## 多态关联

有时一个模型可以挂载到多种不同的父模型上——例如用户可以同时在博客文章和视频下发表评论。与其分别创建多张 `comments` 表，不如使用多态关联将所有评论存放在同一张表中，并记录每条评论所属父记录的类型和主键。

`comments` 表需要包含父记录的类型列和主键列。表结构构造器的 `morphs` 辅助方法会自动添加这两列并建立复合索引：

```rust
tx.schema()
    .create("comments", |table| {
        table.id();
        table.text("body");
        table.morphs("commentable");
        table.timestamps();
    })
    .await?;
```

`morphs("commentable")` 会创建字符串类型的 `commentable_type` 列和大整数类型的 `commentable_id` 列。如果父模型使用 UUID 或 ULID 主键，请使用 `uuid_morphs` 或 `ulid_morphs`；如果父关联可选，请使用对应的 `nullable_` 变体。

<a name="declaring-polymorphic-relationships"></a>
### 声明多态关联

首先，在一个标注了 `#[morph]` 的枚举中列出评论可以挂载的所有父模型，每个变体持有一个模型类型：

```rust
// src/models/comment.rs
use laravel::model::{MorphTo, MorphType, model, morph};
use laravel::time::Timestamp;

use crate::models::{Post, Video};

#[morph]
pub enum Commentable {
    Post(Post),
    Video(Video),
}

#[model]
pub struct Comment {
    pub id: i64,
    pub body: String,
    pub commentable_type: MorphType<Commentable>,
    pub commentable_id: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,

    #[morph_to]
    pub commentable: MorphTo<Commentable>,
}
```

`#[morph_to]` 字段会自动读取以其命名的两列（`commentable_type` 和 `commentable_id`）。如果父记录是可选的，请用 `Option` 同时包裹这两列以及关联字段（`MorphTo<Option<Commentable>>`）。

类型列中存储每个模型的多态名称，默认为结构体的蛇形命名（`Post` 为 `post`，`BlogPost` 为 `blog_post`）。若要自定义存储名称（例如保留数据库中已有的旧值），请在模型上标注 `#[model(morph = "..")]`：

```rust
#[model(morph = "clip")]
pub struct Video {
    // ...
}
```

`#[morph]` 枚举定义了允许的父模型完整集合：`MorphType<Commentable>` 仅解码和写入枚举中列出的名称（`post` 和 `clip`），且枚举中的所有模型必须拥有相同的主键类型和互不重复的多态名称。如果日后重命名了模型结构体，请使用 `#[model(morph = "..")]` 保留原有的数据库标识符。

接下来，在每个父模型上声明反向关联，将 `#[morph_many]` 或 `#[morph_one]` 指向子模型的 `#[morph_to]` 描述符（拼写错误或未在枚举中列出的父模型会在编译期报错）：

```rust
// src/models/post.rs
use laravel::model::{MorphMany, MorphOne, model};

use crate::models::{Comment, Image};

#[model]
pub struct Post {
    pub id: i64,
    pub title: String,

    #[morph_many(Comment::commentable)]
    pub comments: MorphMany<Comment>,
    #[morph_one(Image::imageable)]
    pub image: MorphOne<Option<Image>>,
}
```

`#[morph_many]` 和 `#[morph_one]` 对应 `#[has_many]` 和 `#[has_one]`，它们会自动按父模型的多态类型过滤，确保视频的评论绝不会出现在同 ID 的文章下：

```rust
let post = Post::query()
    .with((Post::comments, Post::image))
    .find_or_fail(id)
    .await?;

let recent = post
    .comments()
    .order_by(Comment::created_at.desc())
    .limit(10)
    .get()
    .await?;
```

如果父键使用了非默认列名，请传入 `local_key`：

```rust
#[morph_many(Comment::commentable, local_key = "uuid")]
pub comments: MorphMany<Comment>,
```

在 `#[morph_one]` 上，你同样可以使用 [`latest_of_many`](#has-one-of-many) 等 `of_many` 选项来挑选单条突出记录：

```rust
#[morph_one(Image::imageable, latest_of_many)]
pub latest_image: MorphOne<Option<Image>>,
```

<a name="loading-polymorphic-relationships"></a>
### 加载多态关联

像使用 `#[belongs_to]` 一样，通过 `with` 加载 `#[morph_to]` 关联。加载后的字段会自动解引用为多态枚举，你可以直接用 `match` 分别处理每种父类型：

```rust
use crate::models::{Comment, Commentable};

pub async fn index() -> laravel::Result<Page> {
    let comments = Comment::query()
        .with(Comment::commentable)
        .order_by(Comment::created_at.desc())
        .limit(50)
        .get()
        .await?;

    for comment in &comments {
        let title = match &*comment.commentable {
            Commentable::Post(post) => post.title.as_str(),
            Commentable::Video(video) => video.name.as_str(),
        };
    }

    Ok(inertia::render("Comments/Index", props! { comments }))
}
```

如果评论指向了已被删除的父记录，加载非可选的 `MorphTo<Commentable>` 会报错；若可能存在孤儿记录，请使用 `MorphTo<Option<Commentable>>`。

若要针对不同的父变体预加载各自的嵌套关联，请为每个目标模型链式调用 `morph_with`（属于多态枚举之外模型的关联无法编译）。下面的例子加载每条评论及其父记录，同时为文章预加载 `user`，为视频预加载 `channel` 和 `tags`：

```rust
let comments = Comment::query()
    .with(
        Comment::commentable
            .morph_with(Post::user)
            .morph_with((Video::channel, Video::tags)),
    )
    .get()
    .await?;
```

你也可以使用 `query::<T>` 为特定父类型自定义查询：

```rust
let comments = Comment::query()
    .with(
        Comment::commentable.query::<Post>(|posts| {
            posts.with(Post::user).with_count(Post::comments)
        }),
    )
    .get()
    .await?;
```

向已有模型集合预加载时，`load` 和 `load_missing` 同样支持这些描述符；此外，`comment.commentable().first()` 可按需获取单条评论的父记录：

```rust
// 为现有集合中缺失父记录的评论预加载父记录（及每篇文章的作者）...
comments
    .load_missing(Comment::commentable.morph_with(Post::user))
    .await?;

// 按需获取单条评论的父记录...
match comment.commentable().first().await? {
    Some(Commentable::Post(post)) => {
        // ...
    }
    Some(Commentable::Video(video)) => {
        // ...
    }
    None => {
        // 父记录已被删除，或多态列为空...
    }
}
```

由于 `#[morph_to]` 仅指向单条记录，将其传给 `with_count` 无法编译，请改用 `has`。

<a name="filtering-polymorphic-relationships"></a>
### 按关联指向的模型过滤

`has(Comment::commentable)` 匹配父记录存在的评论，而 `doesnt_have` 匹配父记录缺失的评论。若要按特定父类型的列进行过滤，请使用 `of::<Post>()` 缩小关联范围。`has_where` 和 `doesnt_have_where` 均会将查询限定为属于该父类型的评论（视频上的评论将被排除）：

```rust
// 标题包含 Rust 的文章上的评论...
let about_rust = Comment::query()
    .has_where(Comment::commentable.of::<Post>(), Post::title.contains("Rust"))
    .get()
    .await?;

// 标题不包含 Rust 的文章上的评论...
let other_posts = Comment::query()
    .doesnt_have_where(Comment::commentable.of::<Post>(), Post::title.contains("Rust"))
    .get()
    .await?;
```

若要在单次查询中跨多种父类型匹配，请用 `|` 组合 `exists_where` 条件。下面获取所属文章标题包含 `"Rust"` 或所属视频名称包含 `"Rust"` 的所有评论：

```rust
let about_rust = Comment::query()
    .filter(
        Comment::commentable.of::<Post>().exists_where(Post::title.contains("Rust"))
            | Comment::commentable.of::<Video>().exists_where(Video::name.contains("Rust")),
    )
    .get()
    .await?;
```

若要过滤属于某个具体模型实例的评论，请使用 `is(&post)`。它会同时匹配 `commentable_type` 和 `commentable_id`，防止与同 ID 的视频发生碰撞：

```rust
let comments = Comment::query().filter(Comment::commentable.is(&post)).get().await?;
```

从父模型一侧调用 `post.comments()` 查询的是完全相同的行。

如果只需按父类型过滤而没有具体模型实例，可以将类型列与 `MorphType::of` 比较：

```rust
// 属于视频的评论...
let video_comments = Comment::query()
    .filter(Comment::commentable_type.eq(MorphType::of::<Video>()))
    .get()
    .await?;

// 属于除文章外任何父类型的评论...
let non_post_comments = Comment::query()
    .filter(Comment::commentable_type.ne(MorphType::of::<Post>()))
    .get()
    .await?;
```

<a name="writing-polymorphic-relationships"></a>
### 写入多态关联

通过父模型的关联创建评论时，类型列和 ID 列都会自动填充：

```rust
use laravel::model::create;

let comment = create!(post.comments() { body: "Great post!" }).await?;
```

你也可以在 `create!` 或 `update!` 中直接将多态枚举中的任意模型赋值给 `#[morph_to]` 字段：

```rust
use laravel::model::{create, update};

let mut comment = create!(Comment { body: "Great video!", commentable: &video }).await?;

update!(comment { commentable: &post }).await?;
```

Laravel 会立即用所赋模型填充 `comment.commentable`，因此无需额外查询即可读取它。

嵌套创建的工作方式与 `#[has_many]` 相同：在创建文章时内联创建评论，会同时填充 `post.comments` 以及每条评论的 `commentable` 字段：

```rust
let post = create!(Post {
    title: "Hello",
    user: &user,
    comments: [Comment { body: "First!" }, Comment { body: "Second!" }],
})
.await?;
```

每条评论 `commentable` 字段中的 `Post` 不会携带自身已加载的关联，因此其中的 `post.comments` 处于未加载状态。[工厂的 `has` 调用](factories.md#has-one-and-has-many)同样会自动填充 `commentable`，而 `post.comments().create()` 则只返回评论自身的列，直到你显式加载 `Comment::commentable`。

你还可以向 `#[morph_to]` 字段传入 `create!` 构建器或[模型工厂](factories.md#parents-in-a-definition)，在同一事务中先插入父模型：

```rust
// 在同一个事务中一并插入新视频和评论...
let comment = create!(Comment {
    body: "First!",
    commentable: create!(Video { name: "Premiere" }),
})
.await?;

// 或在评论工厂中默认以新文章作为父模型...
#[factory(Comment)]
pub struct CommentFactory;

impl CommentFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<Comment> {
        create!(Comment {
            body: fake.sentence(),
            commentable: Post::factory(),
        })
    }
}
```

<a name="many-to-many-polymorphic-relationships"></a>
### 多对多多态关联

标签是多对多多态关联的经典示例：文章和视频可以共用标签，且每个标签可以应用到多篇文章和多个视频上。一张 `taggables` 中间表即可存储所有链接，使用 `morphs("taggable")` 在 `tag_id` 旁创建两个多态列（`taggable_type` 和 `taggable_id`）：

```rust
tx.schema()
    .create("taggables", |table| {
        table.foreign_id("tag_id");
        table.morphs("taggable");
        table.timestamps();
    })
    .await?;
```

由于中间表没有供 `#[morph_to]` 使用的独立模型，其[中间表模型](#defining-join-row-models)持有一个 `MorphKey<Taggable>` 字段，将 `taggable_type` 和 `taggable_id` 两列打包为单个 `(type, id)` 对：

```rust
// src/models/tag.rs
use laravel::model::{MorphKey, MorphedByMany, join_row, model, morph};
use laravel::time::Timestamp;

use crate::models::{Post, Video};

#[morph]
pub enum Taggable {
    Post(Post),
    Video(Video),
}

#[join_row(table = "taggables")]
pub struct Tagging {
    pub taggable: MorphKey<Taggable>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct Tag {
    pub id: i64,
    pub name: String,

    #[morphed_by_many(Tagging::taggable)]
    pub posts: MorphedByMany<Post>,
    #[morphed_by_many(Tagging::taggable)]
    pub videos: MorphedByMany<Video>,
}
```

在每个可打标签的模型上，声明指向同一个 `MorphKey` 字段的 `#[morph_to_many]`：

```rust
// src/models/post.rs
use laravel::model::{MorphToMany, model};

use crate::models::{Tag, Tagging};

#[model]
pub struct Post {
    pub id: i64,
    pub title: String,

    #[morph_to_many(Tagging::taggable)]
    pub tags: MorphToMany<Tag, Tagging>,
}
```

关联会从 `Tagging` 继承中间表名，并默认关联键列为 `tag_id`（可通过 `#[morph_to_many]` 上的 `related_join_key` 或 `#[morphed_by_many]` 上的 `foreign_join_key` 覆盖）。在 `Tag` 上，为每种可打标签的模型类型各声明一个 `#[morphed_by_many]` 字段。

多对多多态关联支持与 [`#[belongs_to_many]`](#belongs-to-many) 完全相同的查询和写入方法，并会自动按 `taggable_type` 限定每次查询和写入的范围，因此同步视频的标签绝不会影响文章的标签：

```rust
use laravel::model::create;

post.tags().sync([rust.id, laravel.id]).await?;
video.tags().attach(&rust).await?;

let tag = create!(post.tags() { name: "Tutorial" }).await?;
```

由于 `Post::tags` 的字段类型中包含了 `Tagging`（`MorphToMany<Tag, Tagging>`），每个加载出来的标签都会在 `.join` 上暴露中间表行，你可以通过它读取时间戳、额外中间表列，或者通过 `morph()` 和 `key()` 读取多态键值：

```rust
let post = Post::query().with(Post::tags).find_or_fail(1).await?;

for tag in &post.tags {
    let name = &tag.name;
    let tagged_at = tag.join.created_at;
    let morph = tag.join.taggable.morph(); // MorphType<Taggable> ("post")
    let id = tag.join.taggable.key();      // &i64 (1)
}
```

如果在遍历标签时不需要读取中间表列，可以从字段类型中省略 `Tagging`，直接写作 `MorphToMany<Tag>`（或在 `Tag` 上写作 `MorphedByMany<Post>`）：

```rust
#[model]
pub struct Video {
    pub id: i64,
    pub name: String,

    #[morph_to_many(Tagging::taggable)]
    pub tags: MorphToMany<Tag>,
}
```

使用 `MorphToMany<Tag>` 时，遍历 `&video.tags` 会直接产出不带 `.join` 的普通 `Tag` 模型。由于 `#[morph_to_many(Tagging::taggable)]` 属性依然指向 `Tagging`，Laravel 仍会自动填充中间表时间戳，且在写入额外列时依然接受 [`joined!`](#writing-join-row-columns) 值。

<a name="serializing-relationships"></a>
## 序列化关联

当模型被序列化为 JSON（例如在 `Json` 响应或 Inertia props 中）时，已加载的关联会以其字段名出现在 JSON 中，而未加载的关联会自动省略，确保响应中只包含你显式加载的数据：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn show(mut user: User) -> laravel::Result<Json<User>> {
    user.load(User::posts).await?;

    Ok(Json(user))
}
```

该处理器返回包含用户及其已加载 `posts` 数组的 JSON 响应：

```json
{
    "id": 1,
    "name": "Taylor",
    "posts": [
        {
            "id": 1,
            "user_id": 1,
            "title": "Hello"
        }
    ]
}
```

关联模型遵循与顶层模型相同的[序列化规则](models.md#serializing-models)，因此关联模型上标注了 `#[serde(skip)]` 或 `#[serde(skip_serializing)]` 的字段同样会被省略。如果模型指定了 `#[serde(rename_all = "camelCase")]`，关联和聚合键名也会遵循相同的命名转换规则（如 `blogPosts`、`blogPostsCount` 和 `blogPostsSumVotes`）。

#### 序列化聚合值

已加载的关联聚合值会与模型的列并列显示，并带有 `_count`、`_exists`、`_sum_<column>` 和 `_max_<column>` 等后缀（例如 `posts_count`、`posts_sum_votes` 和 `posts_max_published_at`）：

```rust
let user = User::query()
    .with_count(User::posts)
    .find_or_fail(1)
    .await?;
```

```json
{
    "id": 1,
    "name": "Taylor",
    "posts_count": 1
}
```

#### 省略已加载的关联

若要在序列化模型时排除所有已加载的关联和聚合值，请调用 `without_relations()`，它会返回一个仅包含模型自身列的副本：

```rust
Ok(Json(user.without_relations()))
```

```json
{
    "id": 1,
    "name": "Taylor"
}
```

#### 序列化中间表行

当关联包含[中间表模型](#defining-join-row-models)时，每个关联模型序列化时都会把中间表属性嵌套在 `join` 键下：

```json
{
    "id": 1,
    "name": "Taylor",
    "roles": [
        {
            "id": 2,
            "name": "admin",
            "join": {
                "level": "owner",
                "expires_at": null,
                "created_at": "2026-11-10T09:00:00Z",
                "updated_at": "2026-11-10T09:00:00Z"
            }
        }
    ]
}
```

#### 序列化多态关联

已加载的 `#[morph_to]` 关联会直接序列化为底层模型，不带外层枚举包装标签；类型列（`commentable_type`）本身即表明了该嵌套对象代表哪种模型：

```rust
use laravel::prelude::*;

use crate::models::Comment;

pub async fn show(mut comment: Comment) -> laravel::Result<Json<Comment>> {
    comment.load(Comment::commentable).await?;

    Ok(Json(comment))
}
```

对于属于 `Video` 的评论，该处理器返回：

```json
{
    "id": 4,
    "body": "Great video!",
    "commentable_type": "video",
    "commentable_id": 1,
    "commentable": {
        "id": 1,
        "name": "Intro"
    }
}
```

对于包含中间表行的多对多多态关联（如 `MorphToMany<Tag, Tagging>`），中间表行中的 `MorphKey` 字段会序列化为包含 `type` 和 `id` 的对象：

```rust
pub async fn show(mut post: Post) -> laravel::Result<Json<Post>> {
    post.load(Post::tags).await?;

    Ok(Json(post))
}
```

```json
{
    "id": 1,
    "title": "Hello",
    "tags": [
        {
            "id": 1,
            "name": "Rust",
            "join": {
                "taggable": {
                    "type": "post",
                    "id": 1
                },
                "created_at": "2026-11-10T09:00:00Z",
                "updated_at": "2026-11-10T09:00:00Z"
            }
        }
    ]
}
```
