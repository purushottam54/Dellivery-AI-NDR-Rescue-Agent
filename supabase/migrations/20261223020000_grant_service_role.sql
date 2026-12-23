-- Grant service_role full access to all tables and sequences in public schema
-- (needed when tables are created manually or without default privileges).

grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
