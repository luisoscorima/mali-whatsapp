-- La lista de chats de un asesor tardaba segundos: con sus permisos, Postgres estimaba la consulta muy cara y la
-- compilaba (JIT) en cada llamada. Compilar costaba 2 s; ejecutar, 30 ms. Deshacer: ALTER DATABASE … RESET jit.
DO $$ BEGIN
  EXECUTE format('ALTER DATABASE %I SET jit = off', current_database());
END $$;
