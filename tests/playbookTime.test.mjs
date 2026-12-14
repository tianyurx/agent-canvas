import assert from 'node:assert/strict'
import test from 'node:test'
import { cronRule, nextStart, readSchedule } from '../src/playbookTime.ts'

const daily = { cadence:'daily', day:1, time:'08:00' }

test('bilingual chat extracts a single goal and makes an inferred morning time visible', () => {
  assert.deepEqual(readSchedule('每天早上分析美股市场，整理新闻、技术指标，然后生成报告。'), {
    timing:daily, goal:'分析美股市场，整理新闻、技术指标，然后生成报告。', assumed:true,
  })
  for (const text of ['Every morning, Check CI', 'Check CI each morning.', '请帮我创建一个定时任务：每日 Check CI']) {
    assert.deepEqual(readSchedule(text), { timing:daily, goal:'Check CI', assumed:true }, text)
  }
  for (const [text, cadence, day, time] of [
    ['请每天早上八点半，Check CI', 'daily', 1, '08:30'],
    ['每日 ０８：００ Check CI', 'daily', 1, '08:00'],
    ['每天早上 9 点 Check CI', 'daily', 1, '09:00'],
    ['每个工作日下午两点三十分 Check CI', 'weekdays', 1, '14:30'],
    ['周一到周五 07:05 Check CI', 'weekdays', 1, '07:05'],
    ['每星期天晚上九点 Check CI', 'weekly', 0, '21:00'],
    ['每周日 15:10 Check CI', 'weekly', 0, '15:10'],
    ['每周三上午10点 Check CI', 'weekly', 3, '10:00'],
    ['Every weekday at 8 AM, Check CI', 'weekdays', 1, '08:00'],
    ['Schedule Check CI weekdays at 08:45', 'weekdays', 1, '08:45'],
    ['Check CI daily at 12 AM', 'daily', 1, '00:00'],
    ['Check CI every day at 12:30 pm.', 'daily', 1, '12:30'],
    ['Please schedule every Friday at 3:45 PM, Check CI', 'weekly', 5, '15:45'],
    ['Every Saturday morning at 9, Check CI', 'weekly', 6, '09:00'],
    ['Check CI every Sunday at 18:00', 'weekly', 0, '18:00'],
  ]) assert.deepEqual(readSchedule(text), { timing:{cadence, day, time}, goal:'Check CI', assumed:false }, text)
})

test('reject inventory requests, cancellations, ambiguous or unsupported schedules', () => {
  for (const text of [
    'show me daily schedules', '工作日有哪些', '每天要不要生成报告？', 'What runs every morning',
    'Pause every Monday', 'Cancel daily reports', '不要每天整理邮件', '每周四暂停邮件', '每天删除备份',
    '每天', 'every day at 08:00', '每周整理文件', '每周一、三生成报告', '每周一到周三生成报告',
    '每天早上八点前整理报告', '每天早上8点和9点整理报告', '每天下午生成报告', '每天早上17点测试',
    'Every morning at 9 PM, Check CI', 'Daily at 8 check CI', 'Every Monday and Wednesday at 9 AM build',
    'Only if ready, check CI every day', 'Every morning at 7 AM ET check news', 'Every month at 9 AM check',
    'Daily at 09:05 and 16:00 build', 'Every day at 23:74 build', '每周一25:00测试', '每天8点70分检查',
    '每天晚上十二点整理', '每天早上八点一刻检查', '每周一三五检查', 'Daily at 8:15 CDT report',
    'Every morning check CI at 11', 'Daily ' + 'a'.repeat(501), 'Every morning run\0code',
    'Daily at 0 pm build', 'Every Tuesday at 14 pm check', 'daily ' + 'x'.repeat(800), null,
  ]) assert.equal(readSchedule(text), null, String(text))
})

test('once per fixed local time, strictly after the supplied reference instant', () => {
  const at = (day, hour = 8) => Number(new Date(2026, 11, day, hour))
  assert.equal(cronRule(daily), '0 8 * * *')
  assert.equal(cronRule({...daily, cadence:'weekly', day:0}), '0 8 * * 0')
  assert.equal(cronRule({...daily, cadence:'weekdays'}), '0 8 * * 1-5')
  assert.equal(nextStart(daily, at(11) - 1), at(11))
  assert.equal(nextStart(daily, at(11)), at(12))
  assert.equal(nextStart({...daily, cadence:'weekdays'}, at(11)), at(14))
  assert.equal(nextStart({...daily, cadence:'weekly', day:0}, at(13)), at(20))
  assert.equal(nextStart({...daily, cadence:'weekly', day:6}, at(12, 7)), at(12))
})

test('invalid stored fields never reach Croner as interpolated rules', () => {
  for (const timing of [
    null, {}, {...daily, day:7}, {...daily, day:-1}, {...daily, day:'1'}, {...daily, day:2.5},
    {...daily, cadence:'monthly'}, {...daily, time:'24:00'}, {...daily, time:'9:30'},
    {...daily, time:'03:70'}, {...daily, time:'08:00 * * *'}, {...daily, time:['08:00']},
  ]) {
    assert.equal(cronRule(timing), null)
    assert.equal(nextStart(timing, Date.now()), null)
  }
  for (const at of [Infinity, NaN, Number.MAX_SAFE_INTEGER, '']) assert.equal(nextStart(daily, at), null)
})

test('fixed local schedules advance through spring gaps and fire only once during a fold', () => {
  const old = process.env.TZ
  process.env.TZ = 'America/Los_Angeles'
  try {
    assert.equal(nextStart({ ...daily, time:'02:30' }, Date.parse('2026-03-07T02:30:00-08:00')),
      Date.parse('2026-03-08T03:00:00-07:00'))
    const fold = { ...daily, time:'01:30' }
    const first = Date.parse('2026-11-01T01:30:00-07:00')
    assert.equal(nextStart(fold, first - 1), first)
    assert.equal(nextStart(fold, first), Date.parse('2026-11-02T01:30:00-08:00'))
  } finally {
    if (old === undefined) delete process.env.TZ
    else process.env.TZ = old
  }
})
