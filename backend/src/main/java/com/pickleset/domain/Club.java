package com.pickleset.domain;

import jakarta.persistence.*;
import java.time.Instant;

/**
 * Represents a pickleball club managed by an owner (HOST) and optional CO_HOST admins.
 * A club owns a persistent roster of players and hosts up to a capped number of recent sessions.
 * Relationships use explicit foreign-key IDs (e.g., {@code ownerId}) rather than JPA object graphs
 * to avoid lazy-loading pitfalls and keep queries predictable.
 */
@Entity
@Table(name = "clubs")
public class Club {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 120)
    private String name;

    // URL-safe unique identifier used for shareable club links
    @Column(name = "public_slug", nullable = false, unique = true, length = 64)
    private String publicSlug;

    // User ID of the club creator; always holds the HOST role in club_admins
    @Column(name = "owner_id", nullable = false)
    private Long ownerId;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    public Long getId() { return id; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getPublicSlug() { return publicSlug; }
    public void setPublicSlug(String publicSlug) { this.publicSlug = publicSlug; }
    public Long getOwnerId() { return ownerId; }
    public void setOwnerId(Long ownerId) { this.ownerId = ownerId; }
    public Instant getCreatedAt() { return createdAt; }
}
