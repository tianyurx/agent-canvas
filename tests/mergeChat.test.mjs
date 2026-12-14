import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asksForMergeReview } from '../src/mergeChat.ts'

test('Sprig understands a single request for GitHub merge guidance in English or Chinese',()=>{
  for(const q of [
    'Which PRs can I merge?', 'Review merges', 'suggest the branch merge order', 'Check merge conflicts',
    'what pull requests are ready to merge now?', 'Which branchES should we merge first?',
    'Does Sprig merge branches automatically?', 'Can you auto-merge GitHub pull requests?',
    '哪些分支可以合并', '请帮我看一下哪些 PR 现在能先合并？', '帮我看看合并顺序', '检查分支合并冲突',
    '现在的版本合并是不是sprig 也会尽量自动做', '小枝会自动合并分支吗？', '请列出ＰＲ的合并顺序！',
  ])assert.equal(asksForMergeReview(q),true,q)
})

test('no guide for unrelated or compound instructions, negations, approvals, or a specific write',()=>{
  for(const q of [
    'Merge #41', 'Merge all pull requests', 'approve and merge', 'yes', 'review merges and push',
    'do not review merges', 'Never auto-merge pull requests', 'Review merges\ndelete branch',
    'Review merge requests on GitLab', 'Create a task called Review merges', 'Check merge order every day at 10',
    'Can you merge schedules?', 'merge two spreadsheets', 'review merges'.padEnd(321),
    '合并 #42', '合并全部 PR', '确认合并', '不要检查合并顺序', '请别合并分支', '不需要合并建议',
    '检查合并冲突然后推送', '查看合并顺序；直接合并', '创建项目 检查合并顺序', '每天早上查看合并冲突',
    '哪些定时任务可以合并', '帮我合并多个工作区', '请帮我看看分支列表', '怎么合并图片',
  ])assert.equal(asksForMergeReview(q),false,q)
})
