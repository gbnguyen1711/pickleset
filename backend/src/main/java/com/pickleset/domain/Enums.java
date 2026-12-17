package com.pickleset.domain;

/**
 * Central container for all domain enums persisted as string columns across PickleSet entities.
 */
public final class Enums {
    private Enums() {}

    /** Administrative role within a club: HOST owns the club; CO_HOST assists with sessions. */
    public enum ClubRole { HOST, CO_HOST }

    /** Optional player gender metadata (currently informational, not a hard pairing constraint). */
    public enum Gender { MALE, FEMALE, UNSPECIFIED }

    /** Session format: regular CLUB play vs. drop-in OPEN_PLAY. */
    public enum SessionMode { CLUB, OPEN_PLAY }

    /**
     * Court assignment strategy:
     * SHARED_POOL rotates all ready players across all courts;
     * PER_COURT confines players to their assigned court's sub-pool.
     */
    public enum CourtRotationMode { SHARED_POOL, PER_COURT }

    /** Lifecycle state of a session: DRAFT (setup) -> LIVE (active) -> ENDED (archived). */
    public enum SessionStatus { DRAFT, LIVE, ENDED }

    /** Participation state of a player within a session. Only READY/PLAYING players are eligible for pairing. */
    public enum PlayerSessionStatus { ABSENT, READY, PLAYING, RESTING, LEFT }

    /** Pairing strategy used for a match: BALANCED (similar skill) vs. MENTOR_MIX (mixed skill). */
    public enum MatchType { BALANCED, MENTOR_MIX }

    /** Tracks whether a completed match already has final scores recorded. */
    public enum ScoreStatus { PENDING, UPDATED }

    /** Lifecycle state of a match on a court: QUEUED ("next up") -> PLAYING -> COMPLETED. */
    public enum MatchStatus { QUEUED, PLAYING, COMPLETED }

    /** Platform-wide RBAC role (strictly separate from club-level {@link ClubRole}). */
    public enum SystemRole { USER, SUPPORT, MODERATOR, SUPER_ADMIN }

    /** Account standing used for instant suspension across all endpoints. */
    public enum UserStatus { ACTIVE, SUSPENDED }

    /** Subscription tier determining club quota and future commercial entitlements. */
    public enum PlanTier { FREE, PRO, ENTERPRISE }
}
