export type GameResult = "win" | "draw" | "loss" | "unknown";
export type PieceColor = "white" | "black" | "unknown";
export type DayStatus = "today" | "live" | "upcoming" | "past" | "unknown";

export type Game = {
  round: number;
  board: number;
  opponent: string;
  opponentFideId?: string;
  opponentSnr?: string;
  opponentTitle: string;
  opponentRating: number | null;
  opponentFed: string;
  opponentClub: string;
  opponentPoints: number | null;
  result: GameResult;
  resultRaw: string;
  score: number | null;
  /** Result without a game over the board: counts for tournament points, not for played-game statistics. */
  unplayed?: "forfeit" | "bye";
  color: PieceColor;
  tournamentId: string;
  tournamentName: string;
  tournamentDate: string;
  location: string;
};

export type NextGame = {
  round: number;
  board: number;
  color: PieceColor;
  opponent: string;
  opponentFideId?: string;
  opponentTitle: string;
  opponentRating: number | null;
  opponentFed: string;
  opponentPoints: number | null;
  url: string;
  startsAt: string;
  /** Round date (YYYY-MM-DD) when the pairing page gives it. */
  startsOn?: string;
  opponentSnr?: string;
  glance?: OpponentGlance | null;
  /** Set when this round is a bye: the points already credited for it. */
  byePoints?: number | null;
  /** The opponent's games in this tournament so far (from their player card). */
  oppDay?: OpponentDay | null;
};

export type OpponentDay = {
  points: number | null;
  games: Array<{ round: number; opponent: string; result: GameResult; color: PieceColor }>;
};

/** Valters's place with everyone on the same points, from the tournament's ranking list. */
export type Placing = {
  /** Shared place: from–to among players with equal points (from === to when alone). */
  from: number;
  to: number;
  tied: number;
  /** Official place (chess-results "Rk."), decided by tiebreaks; missing in placings cached by older code. */
  rank?: number;
  points: number | null;
  tiebreaks: Array<{ label: string; value: string }>;
  /** FIDE rating change shown by chess-results ("rtg+/-"), when the tournament is rated. */
  ratingChange: number | null;
  /** Valters's sports class as the ranking list shows it ("III", "IV", or ""). */
  ownClass: string;
  /** Points of every player (running tournament only), for "with a win you would be …". */
  field: number[] | null;
};

export type ScheduleRow = { round: number; date: string; time: string };

/** A tournament for Valters's level that he is not entered in (yet). */
export type Upcoming = {
  id: string;
  name: string;
  url: string;
  startDate: string;
  endDate: string;
  location: string;
  timeControl: string;
  rounds: number | null;
  fideRated: boolean;
};

export type OpponentGlance = {
  fideId: string;
  tournaments: number;
  bestRank: number | null;
  recent: Array<{
    name: string;
    endDate: string;
    rank: number | null;
    rounds: number | null;
    fieldSize: number | null;
  }>;
};

export type StandingRow = {
  rank: number;
  name: string;
  points: number | null;
  club: string;
};

export type Standings = {
  above: StandingRow | null;
  below: StandingRow | null;
};

export type Tournament = {
  id: string;
  name: string;
  url: string;
  playerUrl: string;
  startDate: string;
  endDate: string;
  rank: number | null;
  rounds: number | null;
  fieldSize: number | null;
  club: string;
  fed: string;
  points: number | null;
  performance: number | null;
  startingRank: number | null;
  birthYear: string;
  location: string;
  timeControl: string;
  organizer: string;
  lastUpdate: string;
  roundsScheduled: number | null;
  partial: boolean;
  awaitingPairing: boolean;
  nextGame: NextGame | null;
  standings: Standings | null;
  placing: Placing | null;
  schedule: ScheduleRow[];
  fideRated: boolean;
  games: Game[];
};

export type Opponent = {
  key: string;
  name: string;
  club: string;
  fed: string;
  games: number;
  pending: number;
  scored: number;
  wins: number;
  draws: number;
  losses: number;
  score: number;
  lastDate: string;
  lastTournament: string;
  lastLocation: string;
  lastResult: GameResult;
  meetings: Game[];
};

export type Dossier = {
  player: {
    name: string;
    fideId: string;
    rating: number | null;
    birthYear: string;
    club: string;
    fed: string;
  };
  fetchedAt: string;
  nextCheckAt: string;
  today: string;
  tournaments: Tournament[];
  opponents: Opponent[];
  totals: {
    tournaments: number;
    games: number;
    pending: number;
    scored: number;
    wins: number;
    draws: number;
    losses: number;
    score: number;
    bestRank: number | null;
  };
  partialNote: string | null;
  upcoming: Upcoming[];
};

export type LoadResult =
  | { ok: true; dossier: Dossier; stale: boolean; warning: string | null }
  | { ok: false; error: string; nextCheckAt?: string };

