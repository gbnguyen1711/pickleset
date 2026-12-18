package com.pickleset.domain;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;

/**
 * Represents a regular club member belonging to a {@link Club}'s roster.
 * Skill ratings ({@code recRating}, optionally {@code duprRating}) drive the pairing engine's
 * Golden Cycle match generation.
 */
@Entity
@Table(name = "players")
public class Player {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "club_id", nullable = false)
    private Long clubId;

    @Column(nullable = false, length = 80)
    private String name;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private Enums.Gender gender = Enums.Gender.UNSPECIFIED;

    // Recreational skill rating (typically 2.00 - 5.00), always required for pairing
    @Column(name = "rec_rating", nullable = false, precision = 4, scale = 2)
    private BigDecimal recRating;

    // Optional official DUPR rating; displayed for reference if available
    @Column(name = "dupr_rating", precision = 5, scale = 3)
    private BigDecimal duprRating;

    @Column(length = 240)
    private String notes;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    public Long getId() { return id; }
    public Long getClubId() { return clubId; }
    public void setClubId(Long clubId) { this.clubId = clubId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public Enums.Gender getGender() { return gender; }
    public void setGender(Enums.Gender gender) { this.gender = gender; }
    public BigDecimal getRecRating() { return recRating; }
    public void setRecRating(BigDecimal recRating) { this.recRating = recRating; }
    public BigDecimal getDuprRating() { return duprRating; }
    public void setDuprRating(BigDecimal duprRating) { this.duprRating = duprRating; }
    public String getNotes() { return notes; }
    public void setNotes(String notes) { this.notes = notes; }
    public Instant getCreatedAt() { return createdAt; }
}
