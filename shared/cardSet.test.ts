import { describe, expect, it } from 'vitest'
import { cardSetFileName, makeCardSet, parseCardSet, readCardSet, type CardSet } from './cardSet.ts'
import { MAX_CHARACTERS, type CharacterEdit } from './game.ts'
import { SAMPLE_CHARACTERS } from './sampleCharacters.ts'

const quill: CharacterEdit = { name: 'Quill', role: 'Rogue', hp: 9, trait: '', abilities: [{ name: 'Stab', cost: 1, text: 'Hit.' }] }
const fileWith = (characters: unknown[], extra: object = {}) => ({ format: 'card-playground-set', version: 1, name: 'Pirates', characters, ...extra })
const errorFor = (value: unknown) => {
  const result = readCardSet(value)
  return result.ok ? null : result.error
}

describe('makeCardSet', () => {
  it('keeps every character without ids or extra fields', () => {
    const set = makeCardSet('  Samples ', SAMPLE_CHARACTERS.map((def) => ({ ...def, art: 'x.png' })))
    expect(set.format).toBe('card-playground-set')
    expect(set.version).toBe(1)
    expect(set.name).toBe('Samples')
    expect(set.characters).toHaveLength(SAMPLE_CHARACTERS.length)
    expect(set.characters[0]).toEqual({
      name: SAMPLE_CHARACTERS[0].name,
      role: SAMPLE_CHARACTERS[0].role,
      hp: SAMPLE_CHARACTERS[0].hp,
      trait: SAMPLE_CHARACTERS[0].trait,
      abilities: SAMPLE_CHARACTERS[0].abilities,
    })
  })

  it('reads back what it wrote, through JSON', () => {
    const set = makeCardSet('Samples', SAMPLE_CHARACTERS)
    expect(parseCardSet(JSON.stringify(set, null, 2))).toEqual({ ok: true, set })
  })
})

describe('readCardSet', () => {
  it('tidies the characters and the name', () => {
    const result = readCardSet(fileWith([{ ...quill, name: ' Quill ', id: 'x', art: 'y' }], { name: `  ${'P'.repeat(60)}` }))
    expect(result).toEqual({
      ok: true,
      set: { format: 'card-playground-set', version: 1, name: 'P'.repeat(40), characters: [quill] } satisfies CardSet,
    })
  })

  it('allows a missing name, trait or ability list', () => {
    const { trait: _trait, abilities: _abilities, ...bare } = quill
    const result = readCardSet(fileWith([bare], { name: undefined }))
    expect(result).toEqual({ ok: true, set: { format: 'card-playground-set', version: 1, name: '', characters: [{ ...bare, trait: '', abilities: [] }] } })
  })

  it('still loads a set saved before names were single lines, cleaning the names', () => {
    // Names a card set could hold before control characters were taken out of names.
    const saved = fileWith([
      { name: '\u0007', role: 'Rogue\u0007', hp: 9, trait: 'Sneaky.\nVery.', abilities: [{ name: '\u0001\u0002', cost: 1, text: 'Hit.' }] },
      { name: 'Ma\nrla', role: '\u0007', hp: 5, trait: '', abilities: [{ name: 'Zap\t!', cost: 0, text: '' }] },
    ])
    const result = readCardSet(saved)
    expect(result).toEqual({
      ok: true,
      set: {
        format: 'card-playground-set',
        version: 1,
        name: 'Pirates',
        characters: [
          // A name that cleans to nothing gets a plain one; texts on several lines keep their lines.
          { name: 'Character 1', role: 'Rogue', hp: 9, trait: 'Sneaky.\nVery.', abilities: [{ name: 'Ability 1', cost: 1, text: 'Hit.' }] },
          { name: 'Ma rla', role: 'Unknown', hp: 5, trait: '', abilities: [{ name: 'Zap !', cost: 0, text: '' }] },
        ],
      } satisfies CardSet,
    })
    // A blank name was never allowed, and still is not.
    expect(errorFor(fileWith([{ ...quill, name: '  ' }]))).toBe('Character 1 has no name')
  })

  it('says when it is not a card set at all', () => {
    for (const value of [null, 7, 'text', [], {}, { format: 'other', version: 1 }, { format: 'card-playground-set' }]) {
      expect(errorFor(value)).toBe('This file is not a card set')
    }
    expect(errorFor(fileWith([quill], { version: 2 }))).toBe('This card set was made by a newer version of the playground')
  })

  it('says what is wrong with the characters', () => {
    expect(errorFor(fileWith([]))).toBe('This card set has no characters')
    expect(errorFor(fileWith(undefined as unknown as unknown[]))).toBe('This card set has no characters')
    expect(errorFor(fileWith(Array(MAX_CHARACTERS + 1).fill(quill)))).toBe('This card set has 61 characters. A game holds up to 60.')
    expect(errorFor(fileWith([quill, quill, { ...quill, name: ' ' }]))).toBe('Character 3 has no name')
    expect(errorFor(fileWith(['Quill']))).toBe('Character 1 is not a character')
    expect(errorFor(fileWith([{ ...quill, role: 7 }]))).toBe('Character 1 (Quill) has no role')
    expect(errorFor(fileWith([{ ...quill, name: 'Q'.repeat(31) }]))).toBe(`Character 1 (${'Q'.repeat(30)}) has a name longer than 30 letters`)
    expect(errorFor(fileWith([{ ...quill, hp: '9' }]))).toBe('Character 1 (Quill) needs HP from 1 to 99')
    expect(errorFor(fileWith([{ ...quill, hp: 0 }]))).toBe('Character 1 (Quill) needs HP from 1 to 99')
    expect(errorFor(fileWith([{ ...quill, trait: 'x'.repeat(301) }]))).toBe('Character 1 (Quill) has a trait longer than 300 letters')
    expect(errorFor(fileWith([{ ...quill, abilities: {} }]))).toBe('Character 1 (Quill) has abilities that are not a list')
    expect(errorFor(fileWith([{ ...quill, abilities: Array(7).fill(quill.abilities[0]) }]))).toBe('Character 1 (Quill) has more than 6 abilities')
    expect(errorFor(fileWith([{ ...quill, abilities: [null] }]))).toBe('Character 1 (Quill) has a broken ability 1')
    expect(errorFor(fileWith([{ ...quill, abilities: [{ cost: 0, text: '' }] }]))).toBe('Character 1 (Quill) has an ability 1 that has no name')
    expect(errorFor(fileWith([{ ...quill, abilities: [{ name: 'Stab', cost: 21, text: '' }] }]))).toBe(
      'Character 1 (Quill) has an ability 1 that needs a cost from 0 to 20',
    )
    expect(errorFor(fileWith([{ ...quill, abilities: [{ name: 'Stab', cost: 1 }] }]))).toBe('Character 1 (Quill) has an ability 1 with no text')
  })
})

describe('parseCardSet', () => {
  it('never throws on bad text', () => {
    expect(parseCardSet('')).toEqual({ ok: false, error: 'This file is not a card set' })
    expect(parseCardSet('{"format":')).toEqual({ ok: false, error: 'This file is not a card set' })
    expect(parseCardSet('null')).toEqual({ ok: false, error: 'This file is not a card set' })
    expect(parseCardSet('{"__proto__": {"format": "card-playground-set"}}')).toEqual({ ok: false, error: 'This file is not a card set' })
  })
})

describe('cardSetFileName', () => {
  it('makes a safe file name', () => {
    expect(cardSetFileName('Pirates & Ninjas v2!')).toBe('pirates-ninjas-v2.json')
    expect(cardSetFileName('')).toBe('card-set.json')
    expect(cardSetFileName('../..')).toBe('card-set.json')
  })
})
