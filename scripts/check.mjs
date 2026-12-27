import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const files = ['index.js', 'client.js', ...['store', 'catalog', 'hub', 'tools', 'server', 'manager', 'organizer', 'routing'].map((x) => `src/${x}.js`), 'vendor/dsh-chat-prune-upstream/lib/index.js']
for (const file of files) {
  const r = spawnSync(process.execPath, ['--check', join(root, file)], { encoding: 'utf8' })
  if (r.status !== 0) { console.error(`语法检查失败 ${file}\n${r.stderr}`); process.exit(1) }
}
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
for (const rel of [pkg.exports['.'], pkg.exports['./client'], pkg.exports['./icon'], pkg.dsh.bundle.patch, ...pkg.files.flatMap((p) => p.includes('*') ? [] : [p])]) {
  if (!existsSync(join(root, rel))) { console.error(`manifest 指向不存在文件：${rel}`); process.exit(1) }
}
if (pkg.private === true) { console.error('开源发布包不应 private:true'); process.exit(1) }
if (!pkg.dsh?.client?.platform) { console.error('缺少 dsh.client 声明'); process.exit(1) }
// Ensure the browser artifact registers the package id as a plain ModuleLoader factory.
const client = readFileSync(join(root, 'client.js'), 'utf8')
if (!client.includes(`id: '${pkg.name}'`) || !client.includes('window.__ModuleLoader__.load')) { console.error('client.js 模块身份不正确'); process.exit(1) }
console.log(`逐语 ${pkg.version}：${files.length} 个模块语法通过，manifest 与客户端身份通过`)
