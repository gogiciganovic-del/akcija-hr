-- idx_regular_prices_chain (chain) je suvišan jer jedinstveni indeks
-- regular_prices_chain_barcode_key (chain, barcode) počinje istim stupcem.
-- Ušteda ~12 MB i brži upis pri dnevnom uvozu.
-- Ne pokreće se iz ovog repoa automatski.

drop index if exists public.idx_regular_prices_chain;
