package com.pickleset.domain;

import jakarta.persistence.*;
import java.time.Instant;

/**
 * Represents an authenticated PickleSet account.
 * Stores a BCrypt password hash, a monotonically increasing {@code tokenVersion} for instant JWT
 * revocation, and platform-level administrative metadata ({@code systemRole}, {@code status},
 * {@code maxClubs}, {@code planTier}) completely independent of club-level {@link ClubAdmin} roles.
 */
@Entity
@Table(name = "users")
public class User {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, unique = true, length = 120)
    private String email;

    @Column(name = "password_hash", nullable = false, length = 255)
    private String passwordHash;

    @Column(name = "display_name", nullable = false, length = 80)
    private String displayName;

    // Embedded in JWT claims ("tv") and checked on every request to support instant token revocation
    @Column(name = "token_version", nullable = false)
    private int tokenVersion = 0;

    @Enumerated(EnumType.STRING)
    @Column(name = "system_role", nullable = false, length = 20)
    private Enums.SystemRole systemRole = Enums.SystemRole.USER;

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false, length = 20)
    private Enums.UserStatus status = Enums.UserStatus.ACTIVE;

    @Column(name = "suspended_reason", length = 240)
    private String suspendedReason;

    @Column(name = "suspended_at")
    private Instant suspendedAt;

    @Column(name = "max_clubs", nullable = false)
    private int maxClubs = 10;

    @Enumerated(EnumType.STRING)
    @Column(name = "plan_tier", nullable = false, length = 20)
    private Enums.PlanTier planTier = Enums.PlanTier.FREE;

    @Column(name = "last_login_at")
    private Instant lastLoginAt;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    public Long getId() { return id; }
    public String getEmail() { return email; }
    public void setEmail(String email) { this.email = email; }
    public String getPasswordHash() { return passwordHash; }
    public void setPasswordHash(String passwordHash) { this.passwordHash = passwordHash; }
    public String getDisplayName() { return displayName; }
    public void setDisplayName(String displayName) { this.displayName = displayName; }
    public int getTokenVersion() { return tokenVersion; }
    public void setTokenVersion(int tokenVersion) { this.tokenVersion = tokenVersion; }
    public Enums.SystemRole getSystemRole() { return systemRole; }
    public void setSystemRole(Enums.SystemRole systemRole) { this.systemRole = systemRole; }
    public Enums.UserStatus getStatus() { return status; }
    public void setStatus(Enums.UserStatus status) { this.status = status; }
    public String getSuspendedReason() { return suspendedReason; }
    public void setSuspendedReason(String suspendedReason) { this.suspendedReason = suspendedReason; }
    public Instant getSuspendedAt() { return suspendedAt; }
    public void setSuspendedAt(Instant suspendedAt) { this.suspendedAt = suspendedAt; }
    public int getMaxClubs() { return maxClubs; }
    public void setMaxClubs(int maxClubs) { this.maxClubs = maxClubs; }
    public Enums.PlanTier getPlanTier() { return planTier; }
    public void setPlanTier(Enums.PlanTier planTier) { this.planTier = planTier; }
    public Instant getLastLoginAt() { return lastLoginAt; }
    public void setLastLoginAt(Instant lastLoginAt) { this.lastLoginAt = lastLoginAt; }
    public Instant getCreatedAt() { return createdAt; }
}
