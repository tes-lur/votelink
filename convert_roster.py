import pandas as pd
import re

# ─── Load the Excel file ──────────────────────────────────────────────────────
file_path = "roster (wnss).xlsx"

# Read all sheets
xl = pd.ExcelFile(file_path)
sheet_name = xl.sheet_names[0]  # Use the first sheet
df = pd.read_excel(file_path, sheet_name=sheet_name)

print(f"Loaded {len(df)} rows from sheet: {sheet_name}")

# ─── Clean column names ──────────────────────────────────────────────────────
df.columns = df.columns.str.strip()
print("Columns found:", df.columns.tolist())

# ─── Map columns ─────────────────────────────────────────────────────────────
# Expected: Nid, Name, Gender, O level Class, Year, A Level Class
# We'll create: qr_code, full_name, class, gender, reg_no

# Rename columns
rename_map = {}
for col in df.columns:
    if col.lower() in ['nid', 'id', 'student id']:
        rename_map[col] = 'qr_code'
    elif col.lower() in ['name', 'full name', 'student name']:
        rename_map[col] = 'full_name'
    elif col.lower() in ['gender', 'sex']:
        rename_map[col] = 'gender_raw'
    elif 'o level' in col.lower() or 'o level class' in col.lower() or 'class' in col.lower():
        rename_map[col] = 'o_level_class'
    elif 'a level' in col.lower() or 'a level class' in col.lower():
        rename_map[col] = 'a_level_class'
    elif 'year' in col.lower():
        rename_map[col] = 'year'

df = df.rename(columns=rename_map)

# ─── Build full_name from Name column ──────────────────────────────────────
if 'full_name' not in df.columns:
    # Try to find name column
    for col in df.columns:
        if 'name' in col.lower():
            df['full_name'] = df[col]
            break
    else:
        raise ValueError("Could not find a name column")

# Clean names: remove extra spaces, capitalize properly
def clean_name(name):
    if pd.isna(name):
        return ""
    name = str(name).strip()
    # Capitalize each word
    words = name.split()
    words = [w.capitalize() for w in words]
    return " ".join(words)

df['full_name'] = df['full_name'].apply(clean_name)

# ─── Build qr_code from Nid ──────────────────────────────────────────────────
if 'qr_code' not in df.columns:
    for col in df.columns:
        if col.lower() in ['nid', 'id', 'student id', 'reg no']:
            df['qr_code'] = df[col].astype(str).str.strip()
            break
    else:
        raise ValueError("Could not find a student ID column")

# Remove any non-numeric characters from qr_code
df['qr_code'] = df['qr_code'].astype(str).str.replace(r'[^0-9]', '', regex=True)

# ─── Build class column ──────────────────────────────────────────────────────
# Priority: A Level Class > O Level Class > Class column

df['class'] = ""

if 'a_level_class' in df.columns:
    # Clean A Level class names
    df['a_level_class'] = df['a_level_class'].astype(str).str.strip()
    df['a_level_class'] = df['a_level_class'].apply(lambda x: "" if x.lower() in ['nan', 'none', ''] else x)

if 'o_level_class' in df.columns:
    df['o_level_class'] = df['o_level_class'].astype(str).str.strip()
    df['o_level_class'] = df['o_level_class'].apply(lambda x: "" if x.lower() in ['nan', 'none', ''] else x)

# Fill class: use A Level if present, otherwise O Level
df['class'] = df['a_level_class'].where(df['a_level_class'] != "", df['o_level_class'])

# ─── Build reg_no from Year or other identifier ─────────────────────────────
if 'reg_no' not in df.columns:
    if 'year' in df.columns:
        df['reg_no'] = df['year'].astype(str).str.strip()
    else:
        df['reg_no'] = "2026"  # Default year

# ─── Gender mapping and inference ──────────────────────────────────────────

# Common Ugandan names mapped to gender (M/F)
# Using a simpler approach to avoid syntax errors
gender_map = {}

# Helper to add names to map
def add_gender_map(names, gender):
    for name in names:
        gender_map[name.lower()] = gender

# Male names (common from roster)
male_names = [
    'jesse', 'edrine', 'arafat', 'james', 'andrew', 'shakur', 'watson', 'alvin',
    'aksam', 'ronald', 'arthur', 'hisham', 'smith', 'daniela', 'joseph', 'blair',
    'great', 'ethan', 'darren', 'aaron', 'jaden', 'ashley', 'devine', 'micheal',
    'geofrey', 'raymond', 'martin', 'rodney', 'joel', 'mark', 'simon', 'peter',
    'paul', 'john', 'david', 'daniel', 'samuel', 'isaac', 'benjamin', 'elijah',
    'gideon', 'joshua', 'caleb', 'isaiah', 'jeremiah', 'jonathan', 'nathan',
    'matthew', 'luke', 'timothy', 'stephen', 'philip', 'christopher', 'michael',
    'richard', 'robert', 'william', 'henry', 'thomas', 'charles', 'george',
    'edward', 'patrick', 'ryan', 'kevin', 'brian', 'sean', 'adam', 'eric',
    'justin', 'jordan', 'brandon', 'tyler', 'kyle', 'zachary', 'jacob', 'dylan',
    'cameron', 'evan', 'aidan', 'landon', 'logan', 'mason', 'oliver', 'owen',
    'parker', 'wyatt', 'liam', 'noah', 'ogwang', 'owiny', 'odongo', 'okello',
    'oloya', 'jovan', 'malcom', 'hakim', 'rashid', 'zaki', 'hussein', 'abdu',
    'ali', 'omar', 'yusuf', 'musa', 'ibrahim', 'ismail', 'adam', 'abraham',
    'isaac', 'jacob', 'david', 'daniel', 'joseph', 'moses', 'aaron', 'samson',
    'victor', 'victor', 'albert', 'allan', 'amos', 'andrew', 'anthony', 'arthur',
    'barack', 'benedict', 'benjamin', 'bernard', 'brian', 'bruno', 'calvin',
    'carlos', 'christian', 'cliff', 'clive', 'collin', 'crispus', 'dale',
    'dale', 'damian', 'damien', 'dan', 'davis', 'dean', 'denis', 'derek',
    'dillon', 'dominick', 'duncan', 'dylan', 'edmond', 'edwin', 'elijah',
    'emmanuel', 'erik', 'ernest', 'ethan', 'eugene', 'evan', 'ezekiel',
    'fabian', 'felix', 'fidel', 'frank', 'fred', 'gabriel', 'gavin', 'gerald',
    'gideon', 'gilbert', 'glen', 'godwin', 'graham', 'grant', 'gregory',
    'hans', 'harold', 'harrison', 'harvey', 'herbert', 'howard', 'hubert',
    'ian', 'irving', 'isaac', 'isaiah', 'jack', 'james', 'jared', 'jason',
    'jayden', 'jeffrey', 'jermaine', 'jessie', 'jethro', 'jimmy', 'joe',
    'joel', 'john', 'johnny', 'jon', 'jordan', 'joseph', 'josh', 'joshua',
    'jovan', 'jude', 'julian', 'justin', 'kato', 'kegan', 'keith', 'kelvin',
    'kenneth', 'kenny', 'kevin', 'kiran', 'kirk', 'kristopher', 'kurt', 'kye',
    'kyle', 'lance', 'larry', 'lawrence', 'leo', 'leon', 'leonard', 'leroy',
    'levi', 'liam', 'lincoln', 'linden', 'lloyd', 'logan', 'louis', 'luca',
    'lucas', 'luke', 'lyle', 'malcolm', 'marc', 'marcel', 'marco', 'marcus',
    'mark', 'markus', 'marvin', 'mason', 'mathew', 'matthew', 'maurice', 'max',
    'maximilian', 'maxwell', 'michael', 'mick', 'miguel', 'mike', 'miles',
    'milton', 'mitchell', 'mohammed', 'morris', 'muhammed', 'nathan', 'nathaniel',
    'neil', 'neville', 'nicholas', 'nick', 'nicky', 'nigel', 'noah', 'noel',
    'norman', 'owen', 'paddy', 'patrick', 'paul', 'percy', 'peter', 'philip',
    'phillip', 'piers', 'quentin', 'randy', 'raphael', 'raymond', 'reginald',
    'reuben', 'rex', 'richard', 'robert', 'robin', 'rodney', 'roger', 'ronald',
    'ronnie', 'ross', 'rowan', 'roy', 'rupert', 'russell', 'ryan', 'sam',
    'sammy', 'samuel', 'scott', 'sean', 'sebastian', 'shane', 'shawn', 'simon',
    'spencer', 'stefan', 'stephen', 'steve', 'steven', 'stuart', 'sydney',
    'taylor', 'terence', 'terry', 'theodore', 'thomas', 'tim', 'timothy',
    'toby', 'todd', 'tom', 'tony', 'trevor', 'tristan', 'troy', 'tyler',
    'tyrone', 'ulysses', 'valentine', 'vance', 'vaughn', 'vernon', 'victor',
    'vincent', 'virgil', 'wade', 'walter', 'warren', 'wayne', 'william',
    'willie', 'winston', 'wyatt', 'xavier', 'zachary', 'zane', 'zion',
]

# Female names (common from roster)
female_names = [
    'beatrice', 'rhina', 'agnes', 'natasha', 'moreen', 'sharon', 'melisa',
    'patience', 'miriam', 'erita', 'apohia', 'triphunt', 'shakirah', 'florence',
    'favour', 'vianne', 'christine', 'zion', 'juliet', 'fatimah', 'samantha',
    'hope', 'tricia', 'shantel', 'jireh', 'nesta', 'daphine', 'rebecca',
    'martha', 'rose', 'jovin', 'treza', 'veronica', 'gorrett', 'pamela',
    'aidah', 'flavia', 'samalie', 'juliana', 'margret', 'sophie', 'catherine',
    'mariam', 'vivian', 'mercy', 'joseline', 'lilian', 'ginah', 'grace',
    'faith', 'joy', 'peace', 'mary', 'esther', 'ruth', 'sarah', 'rachel',
    'hanah', 'judith', 'linda', 'carol', 'diana', 'angela', 'amanda', 'cynthia',
    'brenda', 'sandra', 'victoria', 'margaret', 'jessica', 'karen', 'lisa',
    'nancy', 'betty', 'doris', 'evelyn', 'joan', 'kate', 'laura', 'maria',
    'naomi', 'patricia', 'susan', 'shadia', 'shivan', 'shamim', 'sharot',
    'shillah', 'siidi', 'sylivia', 'taaka', 'tabitha', 'teopista', 'tracy',
    'trinah', 'vanessa', 'winnie', 'zainab', 'zanita', 'zeria', 'anitah',
    'ayebare', 'babirye', 'chebet', 'daizy', 'deborah', 'dorothy', 'edrinah',
    'emilly', 'esera', 'goretti', 'hadijah', 'hafsah', 'hajara', 'hanifah',
    'hawa', 'hephzibah', 'immaculate', 'jalia', 'janet', 'joviah', 'justine',
    'kezia', 'khloe', 'kisaakye', 'komugisha', 'kwagala', 'loyce', 'lynette',
    'madrine', 'majorine', 'marion', 'mirembe', 'modesta', 'mukama', 'nabatanda',
    'nabirye', 'nabukeera', 'nabumira', 'nabulo', 'nabwire', 'nagadya', 'naggayi',
    'nagujja', 'nahurira', 'nakaana', 'nakabale', 'nakabiri', 'nakabugo',
    'nakabuye', 'nakafeero', 'nakagwa', 'nakajubi', 'nakajugo', 'nakalanzi',
    'nakalembe', 'nakalema', 'nakaliisa', 'nakalye', 'nakamatte', 'nakamya',
    'nakandi', 'nakandwa', 'nakanjako', 'nakankaka', 'nakaweesi', 'nakayaga',
    'nakayemba', 'nakayima', 'nakayiza', 'nakazi', 'nakazinga', 'nakijoba',
    'nakimera', 'nakimuli', 'nakinzi', 'nakiranda', 'nakirijja', 'nakirya',
    'nakitto', 'nakiwala', 'nakiyingi', 'nakkazi', 'nakku', 'nakubulwa',
    'nakulima', 'nakunja', 'nakwasa', 'nalakas', 'nalela', 'naliaka', 'nalinnya',
    'nalongo', 'nalubega', 'nalubwama', 'nalufula', 'nalugwa', 'nalukenge',
    'nalumansi', 'nalumbi', 'nalumuli', 'nalunga', 'nalunkuma', 'nalusiba',
    'nalutaaya', 'nalutaa', 'nalwadda', 'nalwanga', 'nalwanyi', 'nalweyiso',
    'namaganda', 'namagembe', 'namagera', 'namaguzi', 'namakula', 'namakuye',
    'namale', 'namanda', 'namara', 'namata', 'namatovu', 'nambi', 'nambooze',
    'nambuya', 'namiiro', 'namirembe', 'namono', 'nampeera', 'nampiima',
    'namubiru', 'namuddu', 'namugambe', 'namugerwa', 'namugga', 'namugooti',
    'namugwanya', 'namuha', 'namujuzi', 'namukasa', 'namukose', 'namukwaya',
    'namuli', 'namulindwa', 'namulondo', 'namulu', 'namumira', 'namungoma',
    'namusisi', 'namusoke', 'namusobya', 'namutosi', 'namutumba', 'namuwan',
    'namuya', 'namuyaga', 'namuyiga', 'namuyomba', 'namwanje', 'namwase',
    'nandagire', 'nandawula', 'nandera', 'nangombe', 'nangonzi', 'nangosya',
    'nangula', 'nanjego', 'nanjobe', 'nanjovu', 'nankabirwa', 'nankaka',
    'nankasa', 'nankasi', 'nankatali', 'nankunda', 'nankwanga', 'nanno',
    'nannyonge', 'nannyunja', 'nanono', 'nansamba', 'nansasi', 'nanseera',
    'nansereko', 'nansobya', 'nansubuga', 'nantaba', 'nantabo', 'nantale',
    'nantege', 'nanteza', 'nanthaba', 'nanyanzi', 'nanyondo', 'nanyonga',
    'nanyumba', 'nanziri', 'nasaka', 'nasamba', 'nasaazi', 'nasanga',
    'nasiibye', 'nasike', 'nasirumbi', 'nasolo', 'nasoma', 'nasonga',
    'nasuba', 'nasujja', 'nasuuna', 'natabo', 'nataka', 'natamba', 'natanda',
    'natangwe', 'natembo', 'natenya', 'natimba', 'natongo', 'natukunda',
    'natumba', 'natungo', 'naturinda', 'nawagala', 'nawanga', 'nawanyi',
    'nawaz', 'nayiga', 'nayima', 'nayina', 'nayombya', 'nayonga', 'nayozzi',
    'nazifah', 'nazzimya', 'nazziwa', 'ndagire', 'ndiba', 'ndoli', 'nebba',
    'nebiyo', 'neema', 'nekesa', 'nekye', 'nerima', 'nessa', 'nessie',
    'ngabirano', 'nganga', 'ngobi', 'ngu', 'nibakira', 'nichole', 'ninsiima',
    'ninsima', 'ninsiime', 'ninsiimbe', 'ninyi', 'nish', 'nissi', 'nobuhle',
    'noeline', 'noerine', 'norah', 'noreen', 'norma', 'nsiimbe', 'nsiima',
    'nsiimye', 'nsonga', 'nsuubuga', 'ntabazi', 'ntale', 'ntanda', 'ntanga',
    'ntegye', 'ntende', 'ntibaitwa', 'ntihemuka', 'ntokyo', 'ntongo', 'ntungwa',
    'ntuyo', 'nubwa', 'nuliat', 'nungwa', 'nuwamanya', 'nwanze', 'nyabato',
    'nyabo', 'nyakana', 'nyakato', 'nyaketcho', 'nyakwezi', 'nyamah', 'nyamwiza',
    'nyandwi', 'nyangoma', 'nyanja', 'nyanjura', 'nyankya', 'nyansa', 'nyanza',
    'nyaruziima', 'nyashat', 'nyathi', 'nyawera', 'nyegesa', 'nyinawumuntu',
    'nyiransenga', 'nyirarukundo', 'nyirarwasa', 'nyirasingizi', 'nyiraturi',
    'nyiratuza', 'nyirinkwaya', 'nyiro', 'nyirongo', 'nyonza', 'nyongyera',
    'nyonyinto', 'nyonyintono', 'nyoro', 'nyumaa', 'nyumba',
]

# Add all names to the map
add_gender_map(male_names, 'M')
add_gender_map(female_names, 'F')

# Additional specific mappings
extra_male = ['ogwang', 'owiny', 'odongo', 'okello', 'oloya']
extra_female = ['nangombe', 'akello', 'amwine', 'amutuhairwe', 'arinda', 'atukunda', 'ayebare', 'babirye', 'biwaga', 'cherop', 'dauda', 'duke', 'gitta', 'godfrey', 'guma', 'jabez', 'kaberuka', 'kagayi', 'kajumba', 'kakande', 'kakooza', 'kakuba', 'kakurugu', 'kamagara', 'kamanyire', 'kambaho', 'kamukama', 'kandole', 'kansime', 'karuhanga', 'kasozi', 'katamba', 'katende', 'kato', 'katongole', 'katuramu', 'kaweesi', 'kayaga', 'kayange', 'kayemba', 'kayongo', 'kazinda', 'kebirungi', 'kekanyo', 'kemigisa', 'kengonzi', 'khamis', 'kibirige', 'kibuuka', 'kigambo', 'kigozi', 'kihumuro', 'kiirya', 'kiiza', 'kikomeko', 'kikonyogo', 'kimera', 'kimuli', 'kinene', 'king', 'kintu', 'kiraya', 'kirobo', 'kiromba', 'kirumira', 'kisakye', 'kisenyi', 'kisitu', 'kisoro', 'kisubi', 'kitaka', 'kitandwe', 'kitibwa', 'kitojo', 'kitoro', 'kitovu', 'kivumbi', 'kizza', 'kobusinge', 'kodi', 'kogere', 'komuhendo', 'komuhangi', 'kongai', 'kooko', 'kote', 'kuleta', 'kulthum', 'kundu', 'kusiima', 'kuteesa', 'kwagala', 'kyabaggu', 'kyagaba', 'kyagulanyi', 'kyahurwa', 'kyakimwa', 'kyalimpa', 'kyamanywa', 'kyambadde', 'kyampi', 'kyamuhendo', 'kyangwa', 'kyanjo', 'kyankya', 'kyarimpa', 'kyasimira', 'kyazze', 'kyeyune', 'kyomuhendo', 'kyosaba', 'lakaraber', 'lamunu', 'lwanga', 'lwanyaga', 'lwasa', 'lwasa', 'mabonga', 'maddox', 'mageni', 'magombe', 'makumbi', 'malumba', 'manzi', 'masaba', 'masaku', 'masembe', 'matovu', 'mawejje', 'mazima', 'mbaale', 'mbagga', 'mbajja', 'mbale', 'mbaziira', 'mbira', 'mboizi', 'mbuga', 'mbulire', 'mirembe', 'miro', 'miti', 'modoi', 'mpeera', 'mpungu', 'muddu', 'mufumbiro', 'mugabi', 'mugagga', 'mugalula', 'muganga', 'mugarura', 'mugenyi', 'mugezi', 'mugisha', 'mugizi', 'mugoya', 'mugwanya', 'muhairwe', 'muhammed', 'muheirwe', 'muhindo', 'muhumuza', 'mujuni', 'mukama', 'mukandoli', 'mukasa', 'mukebezi', 'mukiibi', 'mukisa', 'mukonde', 'mukooza', 'mukoye', 'mulabi', 'mulalira', 'mulangira', 'muldoon', 'mulindwa', 'mulondo', 'mulumba', 'mulungi', 'munanura', 'munguriek', 'munyenye', 'murabyo', 'murungi', 'musaba', 'musagala', 'musajja', 'musana', 'musasizi', 'musenze', 'mushabe', 'musiime', 'musimenta', 'musoke', 'musomba', 'mutabazi', 'mutagubya', 'mutahaba', 'mutakirwa', 'mutamuzi', 'mutanga', 'mutasa', 'mutazindwa', 'mutebi', 'mutesasira', 'mutibwa', 'mutumba', 'mutyaba', 'muwanga', 'muwanguzi', 'muyanja', 'muyinda', 'muyingo', 'muyomba', 'muzamil', 'mwanje', 'mwesigwa', 'mwidani', 'naigaga', 'naikoba', 'nairuba', 'najjemba', 'najjingo', 'najjuka', 'nakachwa', 'nakafeero', 'nakagwa', 'nakalema', 'nakamatte', 'nakamya', 'nakandi', 'nakanwagi', 'nakasi', 'nakato', 'nakawuki', 'nakayenga', 'nakayima', 'nakayiza', 'nakazibwe', 'nakibuuka', 'nakigudde', 'nakijjoba', 'nakimera', 'nakimuli', 'nakintu', 'nakiranda', 'nakirijja', 'nakirya', 'nakisozi', 'nakitto', 'nakiwala', 'nakiyingi', 'nakkazi', 'nakku', 'nakubulwa', 'nakulima', 'nakunja', 'nalakas', 'nalela', 'naliaka', 'nalinnya', 'nalongo', 'nalubega', 'nalubwama', 'nalufula', 'nalugwa', 'nalukenge', 'nalumansi', 'nalumbi', 'nalumuli', 'nalunga', 'nalunkuma', 'nalusiba', 'nalutaaya', 'nalutaa', 'nalwadda', 'nalwanga', 'nalwanyi', 'nalweyiso', 'namaganda', 'namagembe', 'namagera', 'namaguzi', 'namakula', 'namakuye', 'namale', 'namanda', 'namara', 'namata', 'namatovu', 'nambi', 'nambooze', 'nambuya', 'namiiro', 'namirembe', 'namono', 'nampeera', 'nampiima', 'namubiru', 'namuddu', 'namugambe', 'namugerwa', 'namugga', 'namugooti', 'namugwanya', 'namuha', 'namujuzi', 'namukasa', 'namukose', 'namukwaya', 'namuli', 'namulindwa', 'namulondo', 'namulu', 'namumira', 'namungoma', 'namusisi', 'namusoke', 'namusobya', 'namutosi', 'namutumba', 'namuwan', 'namuya', 'namuyaga', 'namuyiga', 'namuyomba', 'namwanje', 'namwase', 'nandagire', 'nandawula', 'nandera', 'nangonzi', 'nangosya', 'nangula', 'nanjego', 'nanjobe', 'nanjovu', 'nankabirwa', 'nankaka', 'nankasa', 'nankasi', 'nankatali', 'nankunda', 'nankwanga', 'nanno', 'nannyonge', 'nannyunja', 'nanono', 'nansamba', 'nansasi', 'nanseera', 'nansereko', 'nansobya', 'nansubuga', 'nantaba', 'nantabo', 'nantale', 'nantege', 'nanteza', 'nanthaba', 'nanyanzi', 'nanyondo', 'nanyonga', 'nanyumba', 'nanziri', 'nasaka', 'nasamba', 'nasaazi', 'nasanga', 'nasiibye', 'nasike', 'nasirumbi', 'nasolo', 'nasoma', 'nasonga', 'nasuba', 'nasujja', 'nasuuna', 'natabo', 'nataka', 'natamba', 'natanda', 'natangwe', 'natembo', 'natenya', 'natimba', 'natongo', 'natukunda', 'natumba', 'natungo', 'naturinda', 'nawagala', 'nawanga', 'nawanyi', 'nawaz', 'nayiga', 'nayima', 'nayina', 'nayombya', 'nayonga', 'nayozzi', 'nazifah', 'nazzimya', 'nazziwa', 'ndagire', 'ndiba', 'ndoli', 'nebba', 'nebiyo', 'neema', 'nekesa', 'nekye', 'nerima', 'nessa', 'nessie', 'ngabirano', 'nganga', 'ngobi', 'ngu', 'nibakira', 'nichole', 'ninsiima', 'ninsima', 'ninsiime', 'ninsiimbe', 'ninyi', 'nish', 'nissi', 'nobuhle', 'noeline', 'noerine', 'norah', 'noreen', 'norma', 'nsiimbe', 'nsiima', 'nsiimye', 'nsonga', 'nsuubuga', 'ntabazi', 'ntale', 'ntanda', 'ntanga', 'ntegye', 'ntende', 'ntibaitwa', 'ntihemuka', 'ntokyo', 'ntongo', 'ntungwa', 'ntuyo', 'nubwa', 'nuliat', 'nungwa', 'nuwamanya', 'nwanze', 'nyabato', 'nyabo', 'nyakana', 'nyakato', 'nyaketcho', 'nyakwezi', 'nyamah', 'nyamwiza', 'nyandwi', 'nyangoma', 'nyanja', 'nyanjura', 'nyankya', 'nyansa', 'nyanza', 'nyaruziima', 'nyashat', 'nyathi', 'nyawera', 'nyegesa', 'nyinawumuntu', 'nyiransenga', 'nyirarukundo', 'nyirarwasa', 'nyirasingizi', 'nyiraturi', 'nyiratuza', 'nyirinkwaya', 'nyiro', 'nyirongo', 'nyonza', 'nyongyera', 'nyonyinto', 'nyonyintono', 'nyoro', 'nyumaa', 'nyumba']

add_gender_map(extra_male, 'M')
add_gender_map(extra_female, 'F')

def infer_gender(name, existing_gender=None):
    """
    Infer gender from name.
    1. Use existing gender if available and valid (M/F)
    2. Check if name or part of name is in gender_map
    3. Heuristics: look at common suffixes/prefixes
    """
    name_lower = str(name).lower().strip()
    if not name_lower:
        return existing_gender or "Unknown"
    
    # Check if we have existing valid gender
    if existing_gender:
        existing_clean = str(existing_gender).strip().upper()
        if existing_clean in ['M', 'F', 'MALE', 'FEMALE']:
            return 'M' if existing_clean.startswith('M') else 'F'
    
    # Check full name in map
    if name_lower in gender_map:
        return gender_map[name_lower]
    
    # Check individual words in name
    words = name_lower.split()
    for word in words:
        if word in gender_map:
            return gender_map[word]
    
    # Heuristics: common suffixes
    female_suffixes = ['a', 'ah', 'ia', 'ina', 'ine', 'ette', 'elle', 'ie', 'y']
    male_suffixes = ['o', 'us', 'ius', 'ius', 'as', 'is', 'es']
    
    # Check for known female prefixes (Ugandan names)
    female_prefixes = ['na', 'nya', 'mu', 'ba', 'ka', 'ki', 'ma']
    
    for prefix in female_prefixes:
        if name_lower.startswith(prefix) and len(prefix) >= 2:
            # Check if it's a known male name with same prefix
            if name_lower not in gender_map:
                return 'F'
    
    # Check first letter: many female names end with 'a' in this dataset
    if name_lower and name_lower[-1] == 'a':
        # But some male names also end with 'a', so check exceptions
        male_exceptions = ['jonathan', 'david', 'abraham', 'isaiah', 'jeremiah', 'samuel']
        if not any(name_lower.startswith(ex) for ex in male_exceptions):
            return 'F'
    
    # Check if name starts with "M" and is likely male
    if name_lower.startswith('m') and len(name_lower) > 2:
        # Check if it might be female
        female_m_names = ['mary', 'maria', 'marian', 'miriam', 'martha', 'margaret', 'margret', 'mirembe', 'mukisa']
        if any(f in name_lower for f in female_m_names):
            return 'F'
        return 'M'
    
    # Default: if we can't determine, return existing or Unknown
    return existing_gender or "Unknown"

# ─── Apply gender inference ──────────────────────────────────────────────────

# Clean the raw gender column
if 'gender_raw' in df.columns:
    df['gender_raw'] = df['gender_raw'].astype(str).str.strip().str.upper()
    df['gender_raw'] = df['gender_raw'].apply(lambda x: "" if x.lower() in ['nan', 'none', ''] else x)

# Apply gender inference
df['gender'] = df.apply(
    lambda row: infer_gender(row['full_name'], row.get('gender_raw', None)),
    axis=1
)

# ─── Clean up ──────────────────────────────────────────────────────────────────

# Remove rows with empty qr_code or full_name
df = df.dropna(subset=['qr_code', 'full_name'])
df = df[df['qr_code'].astype(str).str.strip() != '']
df = df[df['full_name'].astype(str).str.strip() != '']

# ─── Select final columns ──────────────────────────────────────────────────────
final_columns = ['qr_code', 'full_name', 'class', 'gender', 'reg_no']
df_final = df[final_columns].copy()

# Clean class: remove any "nan" strings
df_final['class'] = df_final['class'].astype(str).str.replace('nan', '').str.replace('None', '').str.strip()
df_final['class'] = df_final['class'].apply(lambda x: "" if x.lower() in ['nan', 'none', ''] else x)

# Clean reg_no
df_final['reg_no'] = df_final['reg_no'].astype(str).str.replace('nan', '').str.replace('None', '').str.strip()
df_final['reg_no'] = df_final['reg_no'].apply(lambda x: "" if x.lower() in ['nan', 'none', ''] else x)

# ─── Handle duplicates ──────────────────────────────────────────────────────────
# If duplicate qr_code exists, keep the first one
df_final = df_final.drop_duplicates(subset=['qr_code'], keep='first')

# ─── Sort by class, then name ──────────────────────────────────────────────────
df_final = df_final.sort_values(['class', 'full_name'])

# ─── Save to CSV ──────────────────────────────────────────────────────────────
output_file = "voters_clean.csv"
df_final.to_csv(output_file, index=False, encoding='utf-8')

print(f"\n✅ Saved {len(df_final)} records to {output_file}")
print("\n📊 Gender distribution:")
print(df_final['gender'].value_counts())
print("\n📊 Class distribution:")
print(df_final['class'].value_counts().head(10))
print("\n📊 Sample data:")
print(df_final.head(10).to_string())

# ─── Also show rows with "Unknown" gender for manual review ──────────────────
unknown = df_final[df_final['gender'] == "Unknown"]
if len(unknown) > 0:
    print(f"\n⚠️ {len(unknown)} rows have 'Unknown' gender. Please review:")
    print(unknown[['qr_code', 'full_name', 'gender']].head(20).to_string())