# 字符串处理

- [简介](#introduction)
- [可用方法](#available-methods)
    - [大小写与命名格式](#case)
    - [单复数转换](#plurals)
    - [子串截取](#substrings)
    - [替换与修饰](#replacing)
    - [截断与换行](#shortening-and-wrapping)
    - [填充、脱敏与清理](#padding-masking-and-cleaning)
    - [模式匹配](#matching)
- [随机字符串与唯一标识符](#random-strings-and-identifiers)

<a name="introduction"></a>
## 简介

Laravel 通过 `Str` 扩展 trait 提供了丰富的字符串处理辅助方法，所有 `&str` 和 `String` 都可以直接调用，轻松完成生成 URL slug、格式化字段标签以及截断预览文本等常见任务。由于[预导入（prelude）](prelude.md)已导入 `Str`，这些方法在应用的任何位置都可直接使用：

```rust
use laravel::prelude::*;

let slug = "My First Post".slug();                                       // my-first-post
let label = "first_name".headline();                                     // First Name
let table = "BlogPost".snake().plural();                                 // blog_posts
let preview = "Thanks for the detailed write-up on queues".limit(20);    // Thanks for the detai...
```

在未导入 prelude 的文件中，可以通过 `use laravel::str::Str;` 将该 trait 引入作用域。

所有长度、位置和宽度计算均基于 Unicode 字符而非原始字节，因此 `"这是一段中文".take(2)` 会返回 `"这是"`。仅截取输入一部分的方法（如 `after` 和 `take`）返回借用的 `&str`，而对文本进行转换的方法则会返回新的 `String`。

<a name="available-methods"></a>
## 可用方法

下表按类别列出了 `Str` trait 提供的所有方法。

<a name="case"></a>
### 大小写与命名格式

使用以下方法在不同命名规范之间转换标识符和标题：

| 方法 | 结果 |
| --- | --- |
| `"LaravelRustFramework".snake()` | `laravel_rust_framework` |
| `"LaravelRustFramework".kebab()` | `laravel-rust-framework` |
| `"laravel_rust_framework".studly()` | `LaravelRustFramework` |
| `"laravel_rust_framework".camel()` | `laravelRustFramework` |
| `"a nice title uses the correct case".title()` | `A Nice Title Uses The Correct Case` |
| `"EmailNotificationSent".headline()` | `Email Notification Sent` |
| `"taylor otwell".upper_first()` | `Taylor otwell` |
| `"Taylor".lower_first()` | `taylor` |
| `"laravelRust".split_upper()` | `["laravel", "Rust"]` |
| `"Hello World!".slug()` | `hello-world` |
| `"Hello World!".slug_with("_")` | `hello_world` |
| `"Ünïcödé".ascii()` | `Unicode` |

`slug` 会保留带重音符号的字母，因此 `"Café".slug()` 的结果是 `café`。如果希望同时去掉重音符号，请先调用 `ascii`。

<a name="plurals"></a>
### 单复数转换

| 方法 | 结果 |
| --- | --- |
| `"photo".plural()` | `photos` |
| `"category".plural()` | `categories` |
| `"child".plural()` | `children` |
| `"BlogPost".plural()` | `BlogPosts` |
| `"blog_posts".singular()` | `blog_post` |
| `"people".singular()` | `person` |

`plural` 和 `singular` 遵循英语语法规则。对于 `BlogPost` 这类复合词，它们只会转换最后一个单词并保留其原有的大小写格式。

<a name="substrings"></a>
### 子串截取

以下方法按搜索字符串、前缀、后缀或字符数来截取字符串：

| 方法 | 结果 |
| --- | --- |
| `"app/Http/Kernel".after("/")` | `Http/Kernel` |
| `"app/Http/Kernel".after_last("/")` | `Kernel` |
| `"app/Http/Kernel".before("/")` | `app` |
| `"app/Http/Kernel".before_last("/")` | `app/Http` |
| `"[a] and [b]".between("[", "]")` | `a] and [b` |
| `"[a] and [b]".between_first("[", "]")` | `a` |
| `"https://laravel.com".chop_start("https://")` | `laravel.com` |
| `"Photograph.rs".chop_end(".rs")` | `Photograph` |
| `"Build something amazing!".take(5)` | `Build` |

当原字符串中不包含目标搜索内容时，这些方法会直接返回整个原字符串。

<a name="replacing"></a>
### 替换与修饰

| 方法 | 结果 |
| --- | --- |
| `"this/string".start("/")` | `/this/string` |
| `"this/string".finish("/")` | `this/string/` |
| `"the fox the dog".replace_last("the", "a")` | `the fox a dog` |
| `"Hello World".replace_start("Hello", "Laravel")` | `Laravel World` |
| `"Hello World".replace_end("World", "Laravel")` | `Hello Laravel` |
| `"Tacos are great!".swap(&[("Tacos", "Burritos"), ("great", "fantastic")])` | `Burritos are fantastic!` |

`start` 和 `finish` 仅在字符串尚未包含该前缀或后缀时才进行添加，因此 `"/this/string".start("/")` 仍为 `/this/string`。`replace_start` 和 `replace_end` 也仅在字符串确实以搜索内容开头或结尾时才执行替换。

若要替换所有匹配项，请使用标准库的 `replace`；若只替换第一个匹配项，请使用 `replacen(search, replace, 1)`。

<a name="shortening-and-wrapping"></a>
### 截断与换行

在列表中展示长文章或长评论时，通常需要截取出合适长度的预览。`limit` 按字符数截断，`words` 则按单词数截断：

| 方法 | 结果 |
| --- | --- |
| `"The quick brown fox".limit(9)` | `The quick...` |
| `"The quick brown fox".limit_with(9, " →")` | `The quick →` |
| `"Perfectly balanced, as all things should be.".words(3)` | `Perfectly balanced, as...` |
| `"Perfectly balanced, as all things should be.".words_with(3, " >>>")` | `Perfectly balanced, as >>>` |
| `"This is my name".excerpt("my", 3)` | `Some("...is my na...")` |
| `"The quick brown fox".word_wrap(10)` | `The quick\nbrown fox` |
| `"Hello   world".word_count()` | `2` |

`limit` 和 `words` 仅在确实发生截断时才会附加省略号，且省略号本身不计入长度限制。`excerpt` 会提取目标短语及其前后最多 `radius` 个字符；若未找到该短语则返回 `None`。

<a name="padding-masking-and-cleaning"></a>
### 填充、脱敏与清理

| 方法 | 结果 |
| --- | --- |
| `"42".pad_start(5, '0')` | `00042` |
| `"James".pad_end(10, '-')` | `James-----` |
| `"James".pad_both(10, '_')` | `__James___` |
| `"taylor@example.com".mask('*', 3..)` | `tay***************` |
| `"4242424242424242".mask('*', ..12)` | `************4242` |
| `"  laravel    framework  ".squish()` | `laravel framework` |
| `"/docs//strings///methods".deduplicate('/')` | `/docs/strings/methods` |
| `"(555) 123-4567".digits()` | `5551234567` |

`mask` 接收从字符串开头算起的字符位置范围。若只想展示 16 位银行卡号的最后四位，只需对 `..12` 进行脱敏。当字符串本身已经达到或超过指定宽度时，填充方法会原样返回字符串。

<a name="matching"></a>
### 模式匹配

`resembles` 使用支持 `*` 通配符（可匹配任意个字符，包括零个字符）的模式来校验字符串。该匹配区分大小写且必须覆盖整个字符串，非常适合用来检查路径是否匹配一组模式：

```rust
"posts/1/edit".resembles("posts/*");   // true
"posts/1/edit".resembles("*/edit");    // true
"posts".resembles("posts/*");          // false
```

对于普通的子串、前缀或后缀检查，请直接使用标准库的 `contains`、`starts_with` 和 `ends_with`；对于更复杂的正则匹配，请使用 [`regex`](https://docs.rs/regex) crate。

<a name="random-strings-and-identifiers"></a>
## 随机字符串与唯一标识符

当需要生成邀请链接、API 令牌或唯一标识符时，请使用 `laravel::str` 中的函数，它们均基于操作系统的密码学安全随机数生成器：

```rust
use laravel::str::{self, Ulid, Uuid};

let token: String = str::random(40);         // 40 位字母和数字
let password: String = str::password(16);    // 字母、数字和符号
let id: Uuid = str::uuid();                  // 版本 4 的 UUID
let ordered: Uuid = str::uuid7();            // 按时间排序的版本 7 UUID
let ulid: Ulid = str::ulid();                // ULID，如 01K7XRWX0E4CMFRGZ8F5T0XFJN
```

由于 `uuid7` 和 `ulid` 在开头嵌入了创建时间戳，它们能够按时间顺序排列并顺序追加到数据库的 B-tree 索引中，因此作为数据库主键时比随机的 `uuid` 表现更优。

`random` 和 `password` 返回 `String`，而 `uuid`、`uuid7` 和 `ulid` 则返回强类型的 `Uuid` 和 `Ulid` 值（需要字符串形式时调用 `.to_string()` 即可）。`Uuid` 和 `Ulid` 都可以直接用于模型、数据库查询和路由参数。使用 `Uuid` 或 `Ulid` 作为[主键](models.md#primary-keys)的模型会在创建时自动生成 ID，因此仅在模型主键之外的场景需要生成标识符时，才需要直接调用 `uuid7` 或 `ulid`。
