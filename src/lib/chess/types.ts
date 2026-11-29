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
};

export type LoadResult =
  | { ok: true; dossier: Dossier; stale: boolean; warning: string | null }
  | { ok: false; error: string; nextCheckAt?: string };

