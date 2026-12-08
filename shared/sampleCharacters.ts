import type { CharacterDef } from './game.ts'

// Placeholder characters so there is something to play with.
// These get replaced by the real ones once the card editor exists.
export const SAMPLE_CHARACTERS: CharacterDef[] = [
  {
    id: 'aldric',
    name: 'Aldric',
    role: 'Knight',
    hp: 12,
    trait: 'Shieldwall: allies in the Rearguard behind him take 1 less damage.',
    abilities: [
      { name: 'Strike', cost: 0, text: 'Deal 2 damage to an enemy in the Vanguard.' },
      { name: 'Taunt', cost: 2, text: 'Enemies must target Aldric on their next turn.' },
    ],
  },
  {
    id: 'marla',
    name: 'Marla',
    role: 'Knight',
    hp: 14,
    trait: 'Bulwark: takes 1 less damage from abilities.',
    abilities: [
      { name: 'Bash', cost: 0, text: 'Deal 1 damage to an enemy in the Vanguard.' },
      { name: 'Hold the Line', cost: 2, text: 'Allies in the Vanguard gain 2 HP.' },
    ],
  },
  {
    id: 'seraphine',
    name: 'Seraphine',
    role: 'Paladin',
    hp: 11,
    trait: 'Blessed: at the start of your turn, heal 1 HP.',
    abilities: [
      { name: 'Smite', cost: 1, text: 'Deal 3 damage to an enemy in the Vanguard.' },
      { name: 'Lay on Hands', cost: 2, text: 'Heal an ally 4 HP.' },
    ],
  },
  {
    id: 'orrin',
    name: 'Orrin',
    role: 'Mage',
    hp: 7,
    trait: 'Arcane Surge: the first ability he uses each turn costs 1 less energy.',
    abilities: [
      { name: 'Firebolt', cost: 1, text: 'Deal 3 damage to any enemy.' },
      { name: 'Meteor', cost: 3, text: 'Deal 2 damage to every enemy.' },
    ],
  },
  {
    id: 'elowen',
    name: 'Elowen',
    role: 'Mage',
    hp: 7,
    trait: 'Frostbound: enemies she damages lose 1 energy.',
    abilities: [
      { name: 'Ice Shard', cost: 1, text: 'Deal 2 damage to any enemy.' },
      { name: 'Blizzard', cost: 3, text: 'Deal 1 damage to every enemy.' },
    ],
  },
  {
    id: 'vex',
    name: 'Vex',
    role: 'Sniper',
    hp: 6,
    trait: 'Long Shot: can target the Rearguard even while the Vanguard stands.',
    abilities: [
      { name: 'Aimed Shot', cost: 1, text: 'Deal 4 damage to any enemy.' },
      { name: 'Headshot', cost: 3, text: 'Deal 7 damage to an enemy that is already damaged.' },
    ],
  },
  {
    id: 'rook',
    name: 'Rook',
    role: 'Sniper',
    hp: 7,
    trait: 'Overwatch: deals 2 extra damage to enemies that switched rows this turn.',
    abilities: [
      { name: 'Quick Shot', cost: 0, text: 'Deal 1 damage to any enemy.' },
      { name: 'Pin Down', cost: 2, text: 'Deal 3 damage. The target cannot switch rows next turn.' },
    ],
  },
  {
    id: 'tam',
    name: 'Brother Tam',
    role: 'Cleric',
    hp: 8,
    trait: 'Sanctuary: once per game, an ally that would fall stays at 1 HP.',
    abilities: [
      { name: 'Mend', cost: 1, text: 'Heal an ally 3 HP.' },
      { name: 'Renew', cost: 2, text: 'Heal every ally 2 HP.' },
    ],
  },
  {
    id: 'nyx',
    name: 'Nyx',
    role: 'Rogue',
    hp: 7,
    trait: 'Shadowstep: can switch rows for free.',
    abilities: [
      { name: 'Backstab', cost: 1, text: 'Deal 3 damage to an enemy in the Rearguard.' },
      { name: 'Poison Blade', cost: 2, text: 'Deal 2 damage now and 2 more at the start of their next turn.' },
    ],
  },
  {
    id: 'grull',
    name: 'Grull',
    role: 'Berserker',
    hp: 13,
    trait: 'Bloodrage: deals 1 extra damage for every 3 HP he is missing.',
    abilities: [
      { name: 'Cleave', cost: 1, text: 'Deal 2 damage to two enemies in the Vanguard.' },
      { name: 'Frenzy', cost: 3, text: 'Attack three times.' },
    ],
  },
]
