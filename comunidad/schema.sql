CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,author_name TEXT,name TEXT NOT NULL,description TEXT,kind TEXT NOT NULL,category TEXT DEFAULT '',endpoint_url TEXT,requires_auth INTEGER DEFAULT 0,config TEXT,html TEXT,shots TEXT DEFAULT '[]',logo TEXT DEFAULT '',ad_cost INTEGER DEFAULT 0,reviewed INTEGER DEFAULT 0,hidden INTEGER DEFAULT 0,downloads INTEGER DEFAULT 0,rating_sum INTEGER DEFAULT 0,rating_n INTEGER DEFAULT 0,file_name TEXT,file_size INTEGER DEFAULT 0,created INTEGER,updated INTEGER);
CREATE INDEX IF NOT EXISTS i_pop ON items(hidden,downloads DESC);
CREATE INDEX IF NOT EXISTS i_cat ON items(category);
CREATE TABLE IF NOT EXISTS reviews(item_id TEXT,who TEXT,stars INTEGER,text TEXT,author TEXT,created INTEGER,PRIMARY KEY(item_id,who));
CREATE TABLE IF NOT EXISTS reports(item_id TEXT,who TEXT,reason TEXT,created INTEGER,PRIMARY KEY(item_id,who));
CREATE TABLE IF NOT EXISTS dl(item_id TEXT,who TEXT,day TEXT,PRIMARY KEY(item_id,who,day));
CREATE TABLE IF NOT EXISTS rl(k TEXT PRIMARY KEY,n INTEGER);
