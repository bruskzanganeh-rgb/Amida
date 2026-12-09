import { describe, it, expect } from 'vitest'
import { matchClient } from '@/lib/schedule/match-client'

const clients = [
  { id: 'nso', name: 'Northlight Symphony Orchestra' },
  { id: 'hoh', name: 'Harbour Opera House' },
  { id: 'kfh', name: 'Kungliga Filharmonikerna' },
  { id: 'gso', name: 'Göteborgs Symfoniker AB' },
  { id: 'ls', name: 'Linnea Studios' },
]

describe('matchClient', () => {
  it('matches case-insensitively', () => {
    expect(matchClient('NORTHLIGHT SYMPHONY ORCHESTRA', clients)).toBe('nso')
  })

  it('ignores diacritics, punctuation and company suffixes', () => {
    expect(matchClient('Goteborgs Symfoniker', clients)).toBe('gso')
    expect(matchClient('The Harbour Opera House.', clients)).toBe('hoh')
  })

  it('matches when the schedule adds words around the client name', () => {
    expect(matchClient('Kungliga Filharmonikerna – säsongen 2026/27', clients)).toBe('kfh')
  })

  it('returns null when nothing matches', () => {
    expect(matchClient('Baltic Chamber Players', clients)).toBeNull()
    expect(matchClient(null, clients)).toBeNull()
    expect(matchClient('', clients)).toBeNull()
  })

  it('does not match on a short fragment of a long name', () => {
    expect(matchClient('Opera', clients)).toBeNull()
  })
})
