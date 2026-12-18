-- Asesor de Educación que cambia de equipo: conserva el chat de sus leads abiertos en la categoría que dejó.
CREATE TABLE "user_category_exits" (
    "membership_id" INTEGER NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_category_exits_pkey" PRIMARY KEY ("membership_id", "category"),
    CONSTRAINT "user_category_exits_membership_id_fkey" FOREIGN KEY ("membership_id")
      REFERENCES "user_area_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- kbaumann dejó CA antes de que existiera esta tabla.
INSERT INTO "user_category_exits" ("membership_id", "category")
SELECT m.id, 'ca'
FROM "user_area_memberships" m
JOIN "users" u ON u.id = m.user_id
JOIN "business_areas" a ON a.id = m.business_area_id AND a.slug = 'educacion'
WHERE lower(u.email) = 'kbaumann@mali.pe' AND m.active AND m.access_mode = 'restricted'
  AND NOT EXISTS (
    SELECT 1 FROM "user_program_grants" g JOIN "business_programs" p ON p.id = g.program_id
    WHERE g.membership_id = m.id AND p.slug = 'ca'
  )
ON CONFLICT DO NOTHING;
