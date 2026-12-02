# 数据库：模型工厂

- [简介](#introduction)
- [定义模型工厂](#defining-factories)
    - [模型工厂的存放位置](#where-factories-live)
    - [在定义中指定父模型](#parents-in-a-definition)
    - [工厂状态（States）](#factory-states)
- [使用工厂创建模型](#creating-models-with-factories)
    - [覆盖列属性](#overriding-columns)
    - [序列（Sequences）](#sequences)
- [工厂关联](#factory-relationships)
    - [一对一与一对多](#has-one-and-has-many)
    - [反向归属（Belongs To）](#belongs-to)
    - [多对多（Belongs To Many）](#belongs-to-many)
    - [复用模型（Recycling）](#recycling-models)
- [创建后回调](#after-creating-callbacks)
- [批量插入多行](#inserting-many-rows)
- [模拟数据（Fake Data）](#fake-data)
    - [唯一值](#unique-values)
    - [密码](#passwords)
    - [可重复的随机值](#repeatable-values)
- [在测试中使用工厂](#testing-with-factories)

<a name="introduction"></a>
## 简介

在测试应用或填充数据库时，你经常需要一些逼真的测试记录——例如用于授权测试的用户和文章，或用于本地演示的五十位用户。如果在每个测试里都把所有必填列写一遍，不仅样板代码繁多，一旦新增一个必填列还会导致大量无关测试报错。

模型工厂（Model Factories）为每个模型定义了合理的默认属性，使你的测试和数据填充器只需指定关心的列即可：

```rust
let user = User::factory().create().await?;

let posts = Post::factory()
    .count(3)
    .for_(Post::user, &user)
    .create()
    .await?;
```

新应用已在 `User` 模型定义下方自带了一个 `User` 工厂：

```rust
// src/models/user.rs
use laravel::auth::{Authenticatable, RememberToken};
use laravel::hash::PasswordHash;
use laravel::model::{Faker, IntoCreate, create, factory, model};
use laravel::time::Timestamp;

#[model]
#[derive(Authenticatable)]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    pub email_verified_at: Option<Timestamp>,
    #[serde(skip)]
    pub password: PasswordHash,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[factory(User)]
pub struct UserFactory;

impl UserFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<User> {
        create!(User {
            name: fake.name(),
            email: fake.unique().email(),
            email_verified_at: laravel::now(),
            password: "password",
        })
    }

    pub fn unverified(self) -> Self {
        self.state(|user, _| user.email_verified_at(None::<Timestamp>))
    }
}
```

工厂是一个标注了 `#[factory(User)]` 的单元结构体，它会在模型上生成 `User::factory()` 方法。其 `definition` 方法接收用于生成[模拟数据](#fake-data)的 `Faker` 实例，并以 [`create!`](models.md#creating-models) 表达式的形式返回默认属性；工厂上的其他方法则用于定义可复用的[状态](#factory-states)。

由于 `User::factory().create()` 生成的是与 `create!(User { .. })` 相同的创建构建器，因此模型钩子、事件以及[嵌套创建](models.md#creating-related-models-together)都会自动执行。每次 `create()` 调用都在单个事务中运行，父记录和子记录会一起提交或回滚。

<a name="defining-factories"></a>
## 定义模型工厂

<a name="where-factories-live"></a>
### 模型工厂的存放位置

请像 `User` 那样，将每个模型的工厂直接定义在模型结构体下方，并从 `src/models/mod.rs` 重导出：

```rust
// src/models/mod.rs
mod post;
mod user;

pub use post::{Post, PostFactory};
pub use user::{User, UserFactory};
```

将工厂紧挨着模型存放的好处在于：当你为模型添加新的必填列时，指向工厂的编译错误就出现在同一个文件中。

仅调用 `User::factory()` 的代码只需导入 `User`；同时导出 `UserFactory` 则便于辅助函数和填充器直接引用工厂类型。

<a name="parents-in-a-definition"></a>
### 在定义中指定父模型

与所有 `create!` 调用一样，工厂定义必须提供所有没有数据库默认值的必填列，从而在编译期保证工厂与表结构始终保持同步。对于 `#[belongs_to]` 关联，你可以直接赋值另一个工厂，这样每篇新建的文章都会自动获得一位自己的作者：

```rust
// src/models/post.rs
use laravel::model::{Faker, IntoCreate, create, factory};

use crate::models::User;

#[factory(Post)]
pub struct PostFactory;

impl PostFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<Post> {
        create!(Post {
            user: User::factory(),
            title: fake.sentence(),
            body: fake.paragraph(),
        })
    }
}
```

父用户会在同一事务中与文章一并插入。只要调用方通过属性覆盖、[`for_`](#belongs-to) 或 [`has`](#has-one-and-has-many) 提供了现有用户，Laravel 就会完全跳过定义中的 `User::factory()`。

[`#[morph_to]`](model-relationships.md#polymorphic-relationships) 关联同样接受工厂，因此评论工厂的定义可以设置 `commentable: Post::factory()`，而覆盖写法 `create!(Comment::factory() { commentable: &video })` 则会将评论挂载到视频上。

<a name="factory-states"></a>
### 工厂状态（States）

工厂状态允许你为模型的默认属性定义可复用的修改预设，例如已发布的文章或已封禁的用户。每个状态方法返回 `Self` 并调用 `self.state(...)`，传入一个接收创建构建器和 `Faker` 的闭包：

```rust
// src/models/post.rs
use laravel::time::ToSpan;

impl PostFactory {
    pub fn published(self) -> Self {
        self.state(|post, _| post.published_at(laravel::now()))
    }

    pub fn scheduled(self) -> Self {
        self.state(|post, fake| post.published_at(fake.future(1.week())))
    }
}
```

状态会在 `definition` 之后按链式调用顺序执行，针对同一列的后续状态会覆盖前面的值。由于闭包会为每条创建的行各执行一次，请按值捕获状态参数，再以引用形式传给列的 setter：

```rust
impl PostFactory {
    pub fn titled(self, title: impl Into<String>) -> Self {
        let title = title.into();
        self.state(move |post, _| post.title(&title))
    }
}
```

如果在测试中只需一次性微调，可以直接内联调用 `state`：

```rust
let post = Post::factory()
    .state(|post, _| post.title("Draft"))
    .create()
    .await?;
```

<a name="creating-models-with-factories"></a>
## 使用工厂创建模型

调用 `create()` 并 await 即可插入一条模型并返回它；在 `create()` 之前链式调用 `count(n)` 则会插入多条记录并返回 `Vec`：

```rust
use app::models::User;

let user = User::factory().create().await?;

let users = User::factory()
    .unverified()
    .count(3)
    .create()
    .await?;
```

请务必在 `count` 之前调用自定义的工厂状态方法。调用 `count` 会将构建器转换为 `Many<User>`，它支持 `state`、`sequence` 和关联辅助方法，但不包含 `UserFactory` 上的自定义方法（因此 `User::factory().count(3).unverified()` 无法编译）。

每条创建的记录都会触发模型钩子和 `Created` 事件。若要在创建模型时抑制事件，请链式调用 `quietly()`：

```rust
let users = User::factory().count(50).create().quietly().await?;
```

> [!NOTE]
> 在[数据填充器](seeding.md#muting-model-events)中运行工厂时，可以直接在填充器上使用 `#[seeder(without_events)]` 静默整个填充器的模型事件，而不必在每次调用上链式添加 `quietly()`。

<a name="overriding-columns"></a>
### 覆盖列属性

若要在创建记录时覆盖特定属性，请将工厂传给 `create!`，列名和值类型仍会在编译期进行校验：

```rust
use laravel::model::create;

let taylor = create!(User::factory() {
    name: "Taylor",
    email: "taylor@laravel.com",
})
.await?;
```

你也可以在 `create()` 之后直接链式调用列 setter，这与工厂状态搭配使用非常自然：

```rust
let abigail = User::factory()
    .unverified()
    .create()
    .name("Abigail")
    .await?;
```

你还可以将属性覆盖与 [`has`](#has-one-and-has-many) 结合使用，同时创建关联模型：

```rust
let user = create!(User::factory() { name: "Taylor" })
    .has(User::posts, Post::factory().count(3))
    .await?;
```

若要使用不同的覆盖值创建多条记录，请向 `create!` 传入列表：

```rust
let users = create!([
    User::factory() { name: "Taylor" },
    User::factory() { name: "Abigail" },
])
.await?;
```

<a name="sequences"></a>
### 序列（Sequences）

当某个属性需要在生成的多条记录之间交替变化时，请使用 `sequence`。闭包会接收创建构建器、`Faker` 以及从 0 开始的行索引。例如，创建十位用户，其中每隔一位用户邮箱已验证：

```rust
let users = User::factory()
    .count(10)
    .sequence(|user, _, index| {
        user.email_verified_at((index % 2 == 0).then(laravel::now))
    })
    .create()
    .await?;
```

<a name="factory-relationships"></a>
## 工厂关联

<a name="has-one-and-has-many"></a>
### 一对一与一对多

使用 `has` 通过 `#[has_one]` 或 `#[has_many]` 关联为每个父记录创建关联的子模型：

```rust
let user = User::factory()
    .has(User::posts, Post::factory().published().count(3))
    .create()
    .await?;

assert_eq!(user.posts.len(), 3);
```

Laravel 会自动将每个子记录的外键设为新父记录的 ID，并在返回的模型上填充好关联——因此无需额外查询，`user.posts` 中就已经包含了这三篇文章，每篇文章的 `user` 也已经指向新用户。通过 `#[morph_one]` 或 `#[morph_many]` 创建的子记录同样会自动填充其 `#[morph_to]` 字段。你可以嵌套调用 `has` 并结合 `count` 构建多层树状数据：

```rust
let users = User::factory()
    .count(5)
    .has(
        User::posts,
        Post::factory()
            .count(3)
            .has(Post::comments, Comment::factory().count(2)),
    )
    .create()
    .await?;
```

上述代码会在单个事务中创建 5 位用户、15 篇文章和 30 条评论。如果为关联传入了错误模型类型的工厂（如 `has(User::posts, Comment::factory())`），代码将无法通过编译。

由于 [`#[has_one]`](model-relationships.md#has-one-and-has-many) 关联只持有单条记录（如 `profile: HasOne<Option<Profile>>`），请传入不带 `count` 的单个工厂：

```rust
let user = User::factory()
    .has(User::profile, Profile::factory())
    .create()
    .await?;
```

<a name="belongs-to"></a>
### 反向归属（Belongs To）

使用 `for_` 通过 `#[belongs_to]` 关联将创建的模型关联到同一个共享的父模型。它既接受现有模型，也接受另一个工厂：

```rust
let user = User::factory().create().await?;

let posts = Post::factory()
    .count(3)
    .for_(Post::user, &user)
    .create()
    .await?;

let posts = Post::factory()
    .count(3)
    .for_(Post::user, User::factory().unverified())
    .create()
    .await?;
```

第一次调用将所有三篇文章关联到 `user`；第二次调用则会创建一个未验证的用户，并将三篇文章都归属于该用户。在这两种情况下，工厂定义中的默认 `user: User::factory()` 都会被跳过，不会创建多余的用户。

`for_` 同样支持 [`#[morph_to]`](model-relationships.md#polymorphic-relationships) 关联，可传入多态枚举中列出的任意目标模型或工厂：

```rust
let comments = Comment::factory()
    .count(3)
    .for_(Comment::commentable, &video)
    .create()
    .await?;

let comments = Comment::factory()
    .count(3)
    .for_(Comment::commentable, Post::factory())
    .create()
    .await?;
```

第一个参数必须是模型上的 `#[belongs_to]` 或 `#[morph_to]` 关联描述符（如 `Post::user`），传入 `create!` 表达式而非模型或工厂会编译失败。如果模型对同一目标类型存在多个关联（例如分类的 `parent` 和 `children`），传入错误方向（`Category::children`）会触发 panic 并提示修复方法。

<a name="belongs-to-many"></a>
### 多对多（Belongs To Many）

在 `#[belongs_to_many]` 关联上调用 `has` 时，既可以创建新的关联模型并通过中间表附加，也可以直接附加现有的模型：

```rust
let post = Post::factory()
    .has(Post::tags, Tag::factory().count(3))
    .create()
    .await?;

let tags = Tag::factory().count(3).create().await?;

let posts = Post::factory()
    .count(5)
    .has(Post::tags, &tags)
    .create()
    .await?;
```

第二次调用会将相同的三个标签附加到所有五篇文章上，且每篇返回的文章都已填充好 `post.tags`。与 [`attach`](model-relationships.md#attaching-and-syncing-join-rows) 一样，`has` 支持按值或按引用传入单个模型、数组、`Vec` 或切片。若要在中间表上填充额外列，请传入包含关联模型和 [`db::values!`](queries.md#inserts) 的元组：

```rust
use laravel::db;

let post = Post::factory()
    .has(Post::tags, (Tag::factory().count(2), db::values! { pinned: true }))
    .create()
    .await?;
```

如果中间表列的值取决于每个附加模型的位置，请改为传入接收从 0 开始索引的闭包：

```rust
let post = Post::factory()
    .has(
        Post::tags,
        (&tags, |index: usize| db::values! { pinned: index == 0 }),
    )
    .create()
    .await?;
```

对于声明了[强类型中间表模型](model-relationships.md#defining-join-row-models)的关联（如 `BelongsToMany<Role, Membership>`），请使用 `joined!` 传入中间表属性：

```rust
use laravel::model::joined;

let user = User::factory()
    .has(
        User::roles,
        (Role::factory(), joined!(Membership { level: "owner" })),
    )
    .create()
    .await?;
```

由于工厂在插入后不会重新查询强类型中间表行，在读取中间表字段前请先调用 `load(User::roles)`。

`has` 同样适用于 [`#[morph_to_many]` 和 `#[morphed_by_many]`](model-relationships.md#many-to-many-polymorphic-relationships) 关联，并会自动填充每个中间表行的类型列。带有中间表模型的关联（如 `MorphToMany<Tag, Tagging>`）不会自动填充创建的标签，读取前请先调用 `load(Post::tags)`。

<a name="recycling-models"></a>
### 复用模型（Recycling）

当评论同时引用了文章和用户，而文章本身也引用了用户时，调用 `Comment::factory().create()` 通常会创建两个不同的用户。`recycle` 会在整棵创建树（包括嵌套的父模型和子模型）中，凡是需要创建该类型模型的地方都复用同一个现有模型：

```rust
let user = User::factory().create().await?;

let comments = Comment::factory()
    .count(3)
    .recycle(&user)
    .create()
    .await?;
```

现在每条评论以及每篇文章都关联到了同一个 `user`。`recycle` 也会作用于传给 `for_` 的工厂，因此 `Comment::factory().for_(Comment::post, Post::factory()).recycle(&user)` 只会为 `user` 创建一篇文章。你还可以传入 `&users` 这样的切片，为每个父记录随机挑选一个模型。

你也可以在 `create!` 覆盖调用上使用 `recycle`：

```rust
let comment = create!(Comment::factory() { body: "Thanks!" })
    .recycle(&user)
    .await?;
```

<a name="after-creating-callbacks"></a>
## 创建后回调

当创建一条记录除了填充列或直接关联之外还需要执行额外逻辑时，可以使用 `after_creating` 在工厂事务内为每个新创建的模型运行异步闭包。例如，下面的 `admin` 状态会查找或创建一个共享的 `"admin"` 角色，并将其附加到通过 `User::factory().admin()` 创建的每位用户上：

```rust
// src/models/user.rs
use crate::models::Role;

impl UserFactory {
    pub fn admin(self) -> Self {
        self.after_creating(|user| async move {
            let role = Role::first_or_create(
                Role::name.eq("admin"),
                create!(Role { name: "admin" }),
            )
            .await?;

            user.roles().attach(&role).await?;

            Ok(())
        })
    }
}
```

闭包收到的每个模型都已经加载好了工厂创建的关联。如果回调返回错误，整个事务会回滚并将该错误返回给调用方。

<a name="inserting-many-rows"></a>
## 批量插入多行

当需要填充数千行且不需要返回填充好的模型实例时，请调用 `insert()` 代替 `create()`。它会使用批量多行 `INSERT` 语句写入数据并返回 `()`：

```rust
let users = User::factory().count(10).create().await?;
let posts = Post::factory().count(50).recycle(&users).create().await?;

Comment::factory()
    .count(10_000)
    .recycle(&users)
    .recycle(&posts)
    .insert()
    .await?;
```

`insert` 会自动设置时间戳，但会跳过模型钩子、事件和 `after_creating` 回调。由于它无法创建嵌套的父记录，请通过 `recycle`、`for_` 或在状态中显式指定外键来提供现有父记录，否则调用会在执行前直接返回错误。

<a name="fake-data"></a>
## 模拟数据（Fake Data）

工厂定义、状态和序列都会收到一个 `Faker` 实例，每次运行时生成逼真的随机值：

| 方法 | 返回值 |
| --- | --- |
| `name()`, `first_name()`, `last_name()`, `user_name()` | 姓名或姓/名/用户名 |
| `email()` | `example.com`、`example.org` 或 `example.net` 下的邮箱地址（无法真实收信） |
| `word()`, `words(5)`, `slug()`, `sentence()`, `paragraph()`, `paragraphs(3)` | Lorem ipsum 文本及连字符 slug |
| `number(1..=100)`, `decimal(1..=999, 2)`, `float(0.0..=5.0)` | 范围内的整数、`Decimal` 或 `f64` |
| `boolean(25)` | 25% 概率返回 `true` |
| `pick(&["draft", "review", "live"])` | 随机挑选其中一项 |
| `past(30.days())`, `future(1.week())`, `between(start, end)` | 过去、未来或指定时间段内的 `Timestamp` |
| `past_date(30.days())`, `future_date(1.year())`, `date_between(start, end)` | 过去、未来或指定日期范围内的 `Date` |
| `company()`, `street_address()`, `city()`, `state()`, `postal_code()`, `country()`, `country_code()`, `phone_number()` | 通讯录地址数据 |
| `url()`, `ipv4()`, `ipv6()` | 专用于示例和文档的网址与网络地址 |
| `uuid()`, `ulid()`, `alphanumeric(10)` | 唯一标识符与随机字母数字串 |

<a name="unique-values"></a>
### 唯一值

对于建有唯一索引的列（如 `email`），请在 `Faker` 上链式调用 `unique()`，确保在当前运行的应用内不会生成重复值：

```rust
create!(User {
    name: fake.name(),
    email: fake.unique().email(),
    password: "password",
})
```

当连续多次生成到重复值时，`unique()` 会自动追加数字后缀（例如 `ayla.hirthe.2@example.net`），因此永远不会耗尽。注意 `unique().number(..)` 和 `unique().alphanumeric(..)` 无法追加后缀，当可用范围接近耗尽时会触发 panic。此外，`unique()` 仅追踪内存中已生成的值，不会检查数据库表中已有的记录。

<a name="passwords"></a>
### 密码

当工厂将明文字符串赋值给 `PasswordHash` 列（如 `password: "password"`）时，Laravel 会按应用缓存该 bcrypt 哈希，因此创建 1,000 个测试用户只需计算一次哈希，而不是 1,000 次。而在工厂之外直接调用 `create!` 始终会重新计算哈希。

<a name="repeatable-values"></a>
### 可重复的随机值

当测试因某个随机值而失败时，你希望下一次重跑能稳定复现同一个值。标注了 `#[laravel::test]` 的测试会自动以测试名称作为应用的 `Faker` 种子，因此每次运行同一个测试都会得到完全相同的模拟数据。

如果需要在测试之外获得可重复的随机值（例如用于构建演示数据库的数据填充器），请调用 `Faker::seed` 设置自定义种子：

```rust
use laravel::model::Faker;

Faker::seed(42);
```

<a name="testing-with-factories"></a>
## 在测试中使用工厂

在测试中，使用工厂准备数据库状态、发送请求，并通过 [`assert_model_exists`、`assert_model_missing` 等数据库断言](testing.md#database-assertions)验证结果：

```rust
// tests/posts.rs
use laravel::testing::prelude::*;

use app::models::{Post, User};

#[laravel::test]
async fn users_can_delete_their_posts(app: Application) -> laravel::Result<()> {
    let user = User::factory().create().await?;
    let post = Post::factory().for_(Post::user, &user).create().await?;

    app.delete(&format!("/posts/{}", post.id))
        .acting_as(&user)
        .await
        .assert_redirect();

    app.assert_model_missing(&post).await;

    Ok(())
}
```

由于模拟数据每次运行可能不同，编写断言时请针对测试显式设置的值，或者直接从工厂返回的模型实例中读取（如 `user.email`）。
