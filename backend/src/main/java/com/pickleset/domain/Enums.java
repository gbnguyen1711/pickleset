package com.pickleset.domain;

/**
 * Central container for all domain enums persisted as string columns across PickleSet entities.
 */
public final class Enums {
    private Enums() {}

    /** Administrative role within a club: HOST owns the club; CO_HOST assists with sessions. */
    public enum ClubRole { HOST, CO_HOST }

    /** Optional player gender metadata (informational, not a hard pairing constraint). */
    public enum Gender { MALE, FEMALE, UNSPECIFIED }

    /** Lifecycle state of a session: DRAFT (setup) -> LIVE (active) -> ENDED (archived). */
    public enum SessionStatus { DRAFT, LIVE, ENDED }

    /** Participation state of a player within a session. Only READY/PLAYING players are eligible for pairing. */
    public enum PlayerSessionStatus { ABSENT, READY, PLAYING, RESTING, LEFT }

    /** Tracks whether a completed match already has final scores recorded. */
    public enum ScoreStatus { PENDING, UPDATED }

    /** Lifecycle state of a match on the court: QUEUED ("next up") -> PLAYING -> COMPLETED. */
    public enum MatchStatus { QUEUED, PLAYING, COMPLETED }

    /** Platform-wide RBAC role (strictly separate from club-level {@link ClubRole}). */
    public enum SystemRole { USER, SUPPORT, MODERATOR, SUPER_ADMIN }

    /** Account standing used for instant suspension across all endpoints. */
    public enum UserStatus { ACTIVE, SUSPENDED }

    /** Subscription tier determining club quota and future commercial entitlements. */
    public enum PlanTier { FREE, PRO, ENTERPRISE }
}
