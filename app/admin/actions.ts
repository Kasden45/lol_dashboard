'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdmin } from '../../lib/access.ts'
import { addPlayer, addStat, pickChallenge, Problem, removeIdea, removePlayer, saveIdea, saveSeason, saveStat, saveTitle } from '../../lib/admin.ts'
import { db } from '../../lib/db.ts'
import { Riot } from '../../lib/riot.ts'
import { SECTIONS, type Section, type Stat } from '../../lib/stats.ts'

/** Runs an admin change, then shows the page again with what happened. */
async function change(section: string, work: () => Promise<string | void>) {
  await requireAdmin()
  let message = 'Saved.'
  let failed = false
  try {
    message = (await work()) ?? message
  } catch (error) {
    if (!(error instanceof Problem)) throw error
    message = error.message
    failed = true
  }
  revalidatePath('/', 'layout')
  redirect(`/admin?${new URLSearchParams({ section, message, ...(failed && { failed: '1' }) })}#${section}`)
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '')

export async function addPlayerAction(form: FormData) {
  await change('players', () =>
    addPlayer(db(), new Riot(process.env.RIOT_API_KEY, Date.now() + 20_000), text(form, 'riotId'), text(form, 'kind') === 'roster' ? 'roster' : 'friend'))
}

export async function relabelAction(form: FormData) {
  await change('players', async () => {
    await db()`update lol.players set kind = ${text(form, 'kind') === 'roster' ? 'roster' : 'friend'} where id = ${Number(text(form, 'id'))}`
  })
}

export async function retryAction(form: FormData) {
  await change('players', async () => {
    await db()`update lol.pending_matches set retry_at = now(), attempts = 0 where retry_at is null and player_id = ${Number(text(form, 'id'))}`
    return 'The failed games will be tried again within 10 minutes.'
  })
}

export async function removeAction(form: FormData) {
  await change('players', async () => {
    await removePlayer(db(), Number(text(form, 'id')))
    return 'Removed the player.'
  })
}

export async function saveStatAction(form: FormData) {
  await change('stats', () => {
    const style = text(form, 'style')
    const section = text(form, 'section')
    return saveStat(db(), {
      field: text(form, 'field'), label: text(form, 'label'), what: text(form, 'what'),
      low: form.has('low'), shown: form.has('shown'), missingZero: form.has('missingZero'), section: section in SECTIONS ? (section as Section) : 'main',
      style: (['count', 'minutes', 'rate', 'percent', 'best', 'difference'].includes(style) ? style : 'count') as Stat['style'],
    })
  })
}

export async function addStatAction(form: FormData) {
  await change('stats', async () => {
    await addStat(db(), text(form, 'field'))
    return 'Added the stat to the leaderboard. It’s at the bottom of the list, where you can rename it.'
  })
}

export async function saveSeasonAction(form: FormData) {
  await change('seasons', () => saveSeason(db(), text(form, 'name'), text(form, 'day')))
}

const id = (form: FormData) => (form.get('id') ? Number(form.get('id')) : null)

export async function saveTitleAction(form: FormData) {
  await change('titles', () =>
    saveTitle(db(), id(form), { name: text(form, 'name'), field: text(form, 'field'), highest: text(form, 'highest') === 'true', tease: text(form, 'tease') }))
}

export async function removeTitleAction(form: FormData) {
  await change('titles', async () => {
    await db()`delete from lol.titles where id = ${id(form)}`
    return 'Removed the title. Past winners keep it.'
  })
}

export async function saveIdeaAction(form: FormData) {
  await change('challenge', () =>
    saveIdea(db(), id(form), { name: text(form, 'name'), field: text(form, 'field'), best: text(form, 'best') === 'all' ? null : Number(text(form, 'best')) }))
}

export async function removeIdeaAction(form: FormData) {
  await change('challenge', async () => {
    await removeIdea(db(), id(form)!)
    return 'Removed the challenge, with any votes for it.'
  })
}

export async function pickChallengeAction(form: FormData) {
  await change('challenge', () => pickChallenge(db(), text(form, 'week') === 'next' ? 1 : 0, text(form, 'idea') ? Number(text(form, 'idea')) : null))
}

export async function votingAction(form: FormData) {
  await change('challenge', async () => {
    await db()`update lol.settings set value = ${text(form, 'voting') === 'on' ? 'on' : 'off'} where name = 'voting'`
  })
}
