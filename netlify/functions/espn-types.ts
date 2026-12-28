/** Slice of ESPN's tennis scoreboard payload used by draw/reconcile functions. */

export interface EspnAthlete {
  displayName?: string
}

export interface EspnCompetitor {
  winner?: boolean
  athlete?: EspnAthlete
}

export interface EspnCompetition {
  status?: {
    type?: {
      name?: string
      description?: string
      completed?: boolean
      state?: string
    }
    displayName?: string
  }
  round?: {
    displayName?: string
  }
  competitors?: EspnCompetitor[]
  notes?: Array<{ type?: string; text?: string }>
}

export interface EspnGrouping {
  grouping?: {
    slug?: string
  }
  competitions?: EspnCompetition[]
}

export interface EspnEvent {
  name?: string
  groupings?: EspnGrouping[]
}

export interface EspnScoreboard {
  events?: EspnEvent[]
}
