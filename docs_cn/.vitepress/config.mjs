import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitepress'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const docsDir = path.resolve(__dirname, '..')

function parseSidebarFromDocumentationMd() {
  const filePath = path.join(docsDir, 'documentation.md')
  if (!fs.existsSync(filePath)) return []

  const content = fs.readFileSync(filePath, 'utf-8')
  const groups = []
  let currentGroup = null

  for (const rawLine of content.split(/\r?\n/)) {
    const groupMatch = rawLine.match(/^-\s+##\s+(.+)$/)
    if (groupMatch) {
      currentGroup = {
        text: groupMatch[1].trim(),
        collapsed: false,
        items: [],
      }
      groups.push(currentGroup)
      continue
    }

    const itemMatch = rawLine.match(/^\s+-\s+\[([^\]]+)\]\(([^)]+)\)$/)
    if (itemMatch && currentGroup) {
      const text = itemMatch[1].trim()
      const link = '/' + itemMatch[2].trim().replace(/\.md$/, '')
      currentGroup.items.push({ text, link })
    }
  }

  return groups
}

export default defineConfig({
  lang: 'zh-CN',
  title: 'Laravel for Rust 中文文档',
  description: 'Laravel for Rust 框架简体中文文档',
  base: '/rust-framework/',
  ignoreDeadLinks: true,

  markdown: {
    config: (md) => {
      const defaultCodeInline = md.renderer.rules.code_inline
      md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
        const html = defaultCodeInline(tokens, idx, options, env, self)
        return html.replace(/^<code(\s|>)/, '<code v-pre$1')
      }
    },
  },

  themeConfig: {
    nav: [
      { text: '文档', link: '/installation' },
      { text: '快速入门', link: '/database' },
      { text: 'GitHub', link: 'https://github.com/steve3d/rust-framework' },
    ],

    sidebar: parseSidebarFromDocumentationMd(),

    outline: {
      level: [2, 3],
      label: '本页目录',
    },

    docFooter: {
      prev: '上一篇',
      next: '下一篇',
    },

    lastUpdated: {
      text: '最后更新于',
    },

    search: {
      provider: 'local',
      options: {
        translations: {
          button: {
            buttonText: '搜索文档',
            buttonAriaLabel: '搜索文档',
          },
          modal: {
            noResultsText: '无法找到相关结果',
            resetButtonTitle: '清除查询条件',
            footer: {
              selectText: '选择',
              navigateText: '切换',
              closeText: '关闭',
            },
          },
        },
      },
    },

    sidebarMenuLabel: '菜单',
    returnToTopLabel: '回到顶部',
    darkModeSwitchLabel: '外观',

    socialLinks: [
      { icon: 'github', link: 'https://github.com/steve3d/rust-framework' },
    ],
  },
})
