package com.pickleset;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

/**
 * Main Spring Boot entry point for the PickleSet backend API.
 * Bootstraps JPA repositories, security filters, pairing engine, and REST controllers.
 */
@SpringBootApplication
public class PickleSetApplication {
    public static void main(String[] args) {
        SpringApplication.run(PickleSetApplication.class, args);
    }
}
