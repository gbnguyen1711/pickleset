package com.pickleset.domain;

import jakarta.persistence.*;

/**
 * Represents a physical pickleball court allocated to a {@link Session}.
 * Courts are ordered by {@code displayOrder} and can hold at most one {@code PLAYING} match
 * plus one {@code QUEUED} ("next up") match at any given time.
 */
@Entity
@Table(name = "courts")
public class Court {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "session_id", nullable = false)
    private Long sessionId;

    @Column(nullable = false, length = 60)
    private String name;

    @Column(name = "display_order", nullable = false)
    private int displayOrder = 1;

    // False when a court is not yet open (e.g. starts at 8:00) or already closed (e.g. returned at 10:00)
    @Column(nullable = false)
    private boolean active = true;

    // True when host scheduled this court to close automatically once its current PLAYING match ends
    @Column(name = "closing_after_match", nullable = false)
    private boolean closingAfterMatch = false;

    // Optional scheduled court hours in HH:mm (Vietnam time), e.g. "08:00" - "10:00"
    @Column(name = "scheduled_open_time", length = 5)
    private String scheduledOpenTime;

    @Column(name = "scheduled_close_time", length = 5)
    private String scheduledCloseTime;

    public Long getId() { return id; }
    public Long getSessionId() { return sessionId; }
    public void setSessionId(Long sessionId) { this.sessionId = sessionId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public int getDisplayOrder() { return displayOrder; }
    public void setDisplayOrder(int displayOrder) { this.displayOrder = displayOrder; }
    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }
    public boolean isClosingAfterMatch() { return closingAfterMatch; }
    public void setClosingAfterMatch(boolean closingAfterMatch) { this.closingAfterMatch = closingAfterMatch; }
    public String getScheduledOpenTime() { return scheduledOpenTime; }
    public void setScheduledOpenTime(String scheduledOpenTime) { this.scheduledOpenTime = scheduledOpenTime; }
    public String getScheduledCloseTime() { return scheduledCloseTime; }
    public void setScheduledCloseTime(String scheduledCloseTime) { this.scheduledCloseTime = scheduledCloseTime; }
}
