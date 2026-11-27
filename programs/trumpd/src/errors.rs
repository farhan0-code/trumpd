use anchor_lang::prelude::*;

#[error_code]
pub enum TrumpdError {
    #[msg("Unauthorized caller")]
    Unauthorized,
    #[msg("Invalid session token or session mismatch")]
    InvalidSession,
    #[msg("Session token has expired")]
    SessionExpired,
    #[msg("Invalid gold price")]
    InvalidGoldPrice,
    #[msg("Invalid card tier (expected 0..=2)")]
    InvalidTier,
    #[msg("Invalid asset identifier (expected 0 or 1)")]
    InvalidAsset,
    #[msg("Faucet cooldown active (24h)")]
    CooldownActive,
    #[msg("Deposit value below 10 tUSD minimum")]
    BelowMinimumDeposit,
    #[msg("Maximum of 5 active decks reached")]
    MaxDecksReached,
    #[msg("Deck is already retired")]
    DeckRetired,
    #[msg("Deck has locked stake or active match")]
    DeckLockedOrActive,
    #[msg("Insufficient escrow reserve")]
    InsufficientReserve,
    #[msg("Insufficient liquidity or slippage exceeded")]
    SlippageExceeded,
    #[msg("Invalid amount")]
    ZeroAmount,
    #[msg("Invalid vault role")]
    InvalidVaultRole,
    #[msg("Cannot challenge yourself")]
    SelfChallenge,
    #[msg("Match is not in expected phase")]
    InvalidMatchPhase,
    #[msg("Challenge has expired")]
    ChallengeExpired,
    #[msg("Challenge has not expired yet")]
    ChallengeNotExpired,
    #[msg("Reclaim timeout not reached yet")]
    ReclaimTooEarly,
    #[msg("Account already delegated to Ephemeral Rollup")]
    AlreadyDelegated,
    #[msg("Caller is not the expected opponent")]
    WrongOpponent,
    #[msg("Secret commitment mismatch")]
    CommitmentMismatch,
    #[msg("Player secrets must be sealed and committed secrets revealed")]
    SecretsNotReady,
    #[msg("Permission member cap exceeded")]
    TooManyMembers,
    #[msg("Battle still active or crank not started")]
    BattleNotDone,
    #[msg("Invalid crank signer PDA")]
    InvalidCrankSigner,
    #[msg("Pool already initialized")]
    PoolAlreadyInitialized,
    #[msg("Math overflow")]
    MathOverflow,
}
