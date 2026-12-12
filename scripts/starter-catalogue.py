#!/usr/bin/env python3
"""Builds src/data/starter-grocery.json, the grocery starter catalogue, from Open Food Facts.

Open Food Facts data is under the Open Database License (ODbL): the app credits it
where the catalogue is loaded. Prices are left empty on purpose (they differ per shop).

Inputs (download once, both from Open Food Facts' public bucket on S3):
  dz.jsonl    rows of the products CSV (en.openfoodfacts.org.products.csv) whose barcode
              starts with 613 (GS1 Algeria) or that are sold in Algeria; fields: code,
              product_name, generic_name, quantity, brands_en, categories_tags,
              main_category, countries_tags, unique_scans_n, completeness
  mobile.tsv  lines of the mobile dump (openfoodfacts-mobile-dump-products.tsv.gz) for the
              same barcodes; column 2 holds the names per language.

Usage: python3 scripts/starter-catalogue.py dz.jsonl mobile.tsv src/data/starter-grocery.json
"""
import json
import re
import sys
import unicodedata

AR = re.compile(r"[؀-ۿ]")
LATIN = re.compile(r"[A-Za-zÀ-ÿ]")

# Shelf categories, in the order shown. Rules below map products to them.
CATEGORIES = [
    ("water", "Eaux", "مياه", "#0ea5e9"),
    ("drinks", "Boissons et jus", "مشروبات وعصائر", "#2563eb"),
    ("dairy", "Lait, beurre et yaourts", "حليب وزبدة وياغورت", "#38bdf8"),
    ("cheese", "Fromages", "أجبان", "#eab308"),
    ("coffee", "Café et thé", "قهوة وشاي", "#78350f"),
    ("breakfast", "Petit-déjeuner, confitures et miel", "فطور ومربى وعسل", "#f59e0b"),
    ("biscuits", "Biscuits et gâteaux", "بسكويت وكعك", "#d97706"),
    ("sweets", "Chocolat et confiserie", "شوكولاتة وحلويات", "#a16207"),
    ("snacks", "Chips et apéritifs", "شيبس ومقرمشات", "#ef4444"),
    ("pasta", "Pâtes, couscous et semoule", "عجائن وكسكس وسميد", "#ca8a04"),
    ("basics", "Sucre, farine, riz et légumes secs", "سكر ودقيق وأرز وبقوليات", "#65a30d"),
    ("canned", "Conserves", "مصبرات", "#dc2626"),
    ("oils", "Huiles, sauces et épices", "زيوت وصلصات وتوابل", "#16a34a"),
    ("frozen", "Charcuterie et surgelés", "كاشير ومجمدات", "#7c3aed"),
    ("baby", "Bébé", "مستلزمات الرضع", "#ec4899"),
    ("hygiene", "Hygiène et beauté", "النظافة الشخصية والتجميل", "#db2777"),
    ("cleaning", "Entretien de la maison", "مواد التنظيف", "#9333ea"),
    ("other", "Divers", "متنوعات", "#64748b"),
]
CAT_INDEX = {k: i for i, (k, *_rest) in enumerate(CATEGORIES)}

# (category, latin regex on accent-free lowercase text, arabic substrings). First match wins.
RULES = [
    ("hygiene", r"dentifrice|toothpaste|brosse a dents|savon|soap|shampo|gel douche|deodorant|deo\b|vaseline|lotion|parfum|rasoir|serviettes? hygieniques?|coton|lait de toilette|cosmetic|creme (hydratante|main|visage|corps)|after shave|mouchoir|nivea|garnier|l.?oreal|\bdove\b|colgate|signal|palmolive|pantene|head (and|&) shoulders|gillette|\balways\b|serum|revitalift|shampoing|shampoo",
     ["معجون أسنان", "معجون الأسنان", "صابون", "شامبو", "مزيل العرق", "فازلين", "عطر", "حفاظات نسائية", "مناديل"]),
    ("cleaning", r"javel|lessive|detergent|nettoyant|liquide vaisselle|dishwash|vaisselle|desodorisant|insecticide|assouplissant|eponge|sac poubelle|serpilliere|laundry|bleach|\bisis\b|\btide\b|ariel|persil|\bomo\b|mr propre|harpic|\bpril\b",
     ["جافيل", "منظف", "مسحوق الغسيل", "مسحوق غسيل", "غسيل الأواني", "مبيد"]),
    ("baby", r"\bbebes?\b|\bbaby\b|nourrisson|infant|couches?\b|diaper|bledina|aptamil|guigoz|nidal|\bmois\b|from 6 months|baby milks|baby foods",
     ["رضع", "رضيع", "حفاظات", "للأطفال"]),
    ("water", r"\beaux?\b(?! de javel)|mineral waters|spring waters|\bwaters\b|lalla khedidja|guedila|\bsaida\b|mansourah|\bevian\b",
     ["مياه", "ماء "]),
    ("breakfast", r"confiture|\bjams?\b|\bmiel\b|honey|pate a tartiner|tartiner|spreads|nutella|cereales?\b|cereal|corn ?flakes|flocons|avoine|\boats?\b|muesli|granola|\bdattes?\b|deglet|\bdates\b|peanut butter",
     ["مربى", "عسل", "تمر", "دقلة", "شوفان", "حبوب الفطور", "رقائق الذرة"]),
    ("biscuits", r"biscuit|biscotte|gaufrette|wafer|\bcakes?\b|gateau|madeleine|cookie|galette|rusk|genoise|croissant|brioche|petit beurre|sable|palmier|crackers?",
     ["بسكويت", "كعك", "كيك", "قاليط", "مادلين", "قوفريت", "كرواسون"]),
    ("sweets", r"chocolat|chocolate|bonbon|candies|candy|confiser|caramel|chewing|halwa|halva|loukoum|lukum|turkish delight|toffee|sucette|lollipop|nougat|dragee|marshmallow|\bgomme",
     ["حلوى", "شوكولا", "حلوة", "حلقوم", "علكة", "كراميل"]),
    ("coffee", r"\bcafes?\b|coffee|nescafe|\bthes?\b|\btea\b|teas\b|infusion|tisane|cappuccino|espresso",
     ["قهوة", "شاي", "نسكافي"]),
    ("cheese", r"fromage|cheese|camembert|kiri|vache qui rit|\bedam\b|cheddar|gouda|mozzarella|emmental|\bbrie\b|cheeses",
     ["جبن", "فروماج"]),
    ("dairy", r"\blait\b|\bmilks?\b|yaourt|yogh?o?urt|\braib\b|\blben\b|\bleben\b|\bcremes?\b|\bcream\b|dairy|\bflan\b|danette|beurre|butter|margarine|smen|lactee",
     ["حليب", "ياغورت", "ياورت", "رايب", "لبن", "قشدة", "زبدة", "مرغرين", "سمن"]),
    ("drinks", r"\bsodas?\b|\bjus\b|juice|nectar|boisson|beverage|\bcola\b|limonade|citronn?ade|sirop|syrup|energy|gazeuse|soft drink|\bdrinks?\b|hamoud|selecto|rouiba|ngaous|tchina|ifruit",
     ["مشروب", "عصير", "غازي", "شراب"]),
    ("snacks", r"\bchips\b|crisps|snack|cacahuete|peanut|popcorn|pop corn|amande|almond|noix|pistache|\bnuts\b|graines|apero|bretzel|soufflet",
     ["شيبس", "مقرمشات", "فول سوداني", "كاوكاو", "لوز", "بذور", "بوشار"]),
    ("frozen", r"\bglaces?\b|ice cream|cornet|cachir|kachir|pizza|nuggets|burger|saucisse|hot dog|feuillet|surgele|frozen|merguez|pate brisee|cordon bleu|\bpane\b|jambon|pastrami|charcuterie|sausage|luncheon",
     ["كاشير", "مجمد", "نقانق", "بيتزا", "مثلجات", "بوظة"]),
    ("pasta", r"\bpates?\b(?! (a|de) )|\bpasta|spaghetti|macaroni|vermicelle|couscous|semoule|semolina|\bfrik\b|tlitli|rechta|penne|lasagne|tagliatelle|coquillette|noodle|nouille|indomie|\bmhamsa",
     ["عجائن", "كسكس", "سميد", "معكرونة", "سباغيتي", "فريك", "شعرية", "دويدة", "مقرونة", "طليطلي", "رشتة"]),
    ("basics", r"farine|flour|\briz\b|\brice\b|lentille|pois chiche|chickpea|haricot|\bbeans?\b|\bfeves?\b|legumes secs|\bsucre\b|sugar|levure|yeast|\bsel\b|\bsalt\b|amidon|maizena|cereal flours|semoule fine",
     ["فرينة", "دقيق", "أرز", "عدس", "حمص", "فاصوليا", "لوبيا", "سكر", "خميرة", "ملح", "نشاء"]),
    ("oils", r"huile|\boils?\b|mayonnaise|ketchup|moutarde|mustard|\bsauces?\b|vinaigre|vinegar|epice|spice|poivre|pepper|cumin|ras el hanout|bouillon|\bcubes?\b|maggi|assaisonnement|seasoning|paprika|curcuma|cannelle|harissa",
     ["زيت", "مايونيز", "كاتشب", "صلصة", "خل", "توابل", "بهارات", "فلفل", "كمون", "مرق", "هريسة"]),
    ("canned", r"conserve|concentre|tomate|tomato|sardine|\bthon\b|tuna|maquereau|mackerel|olives?\b|petits pois|\bpois\b|mais doux|champignon|canned|artichaut|anchois",
     ["مصبر", "طماطم", "سردين", "تونة", "تون", "زيتون", "معجون", "بازلاء", "فطر"]),
]
RULES_C = [(c, re.compile(rx), ar) for c, rx, ar in RULES]

# Well-known brands in Algerian shops, used only when the name says nothing about the product.
BRANDS = [
    ("water", r"lalla khedidja|guedila|\bsaida\b|mansoura|\btoudja\b|\bbatna\b|\bmilok\b|\baqua\b"),
    ("drinks", r"\bramy\b|hamoud|\bifri\b|rouiba|ngaous|tchin|pepsi|coca|fanta|schweppes|selecto|youkis|jutop|vitajus|\bamila\b|sprite|\b7 ?up\b|mirinda|red bull|gazouz|\bcidre\b|vimto|\bole\b|amazone"),
    ("dairy", r"soummam|danone|hodna|trefle|candia|celia|activia|\byago\b|danette|jaouda|hislait|lactel|bridel|biolait|\bnadis\b|djurdjura|\bnido\b"),
    ("cheese", r"vache qui rit|\bkiri\b|bonbel|president|\bpicon\b|tartino|\bigloo\b|cheezy"),
    ("biscuits", r"\bbimo\b|\bbimbo\b|\bbifa\b|\bmaxon\b|\bwalid\b|\bmerba\b|ktayef"),
    ("sweets", r"palmary|\bcrunch\b|kitkat|snickers|\bmars\b|\btwix\b|bounty|\bmilka\b|tifra|savana"),
    ("pasta", r"\bsim\b|benamor|sosemie|\bmama\b|\bmatina\b|\bsafina\b|panzani|barilla|\bfrick\b|\bquinoa\b"),
    ("oils", r"\belio\b|fleurial|\bafia\b|\bmaggi\b|\bknorr\b|\bfelfel\b"),
    ("coffee", r"\bfacto\b|\bbonal\b|lavazza|\barome\b|el kahwa|el bahdja"),
    ("breakfast", r"el mordjene|nutella|\bcebon\b|\bdatol\b|optilla"),
    ("canned", r"francisco|mont.?d.?or|sweet corn|\bmais\b"),
]
BRANDS_C = [(c, re.compile(rx)) for c, rx in BRANDS]

# Arabic noun for a product named only in French (first match), and the reverse.
NOUNS = [
    (r"concentre de tomate|double concentre|tomato paste", "معجون طماطم", "Concentré de tomate"),
    (r"huile d.?olive|olive oil", "زيت زيتون", "Huile d'olive"),
    (r"liquide vaisselle", "سائل غسيل الأواني", "Liquide vaisselle"),
    (r"dentifrice", "معجون أسنان", "Dentifrice"),
    (r"pate a tartiner", "شوكولاتة للدهن", "Pâte à tartiner"),
    (r"eau de javel|\bjavel", "جافيل", "Eau de Javel"),
    (r"lait (en )?poudre", "حليب مجفف", "Lait en poudre"),
    (r"creme fraiche", "قشدة", "Crème fraîche"),
    (r"camembert", "جبن كامومبير", "Camembert"),
    (r"fromage|cheese", "جبن", "Fromage"),
    (r"yaourt|yogh?o?urt", "ياغورت", "Yaourt"),
    (r"\braib\b", "رايب", "Raïb"),
    (r"\blben\b|\bleben\b", "لبن", "Lben"),
    (r"\blait\b|\bmilk\b", "حليب", "Lait"),
    (r"beurre|butter", "زبدة", "Beurre"),
    (r"margarine", "مرغرين", "Margarine"),
    (r"\bflan\b", "فلان", "Flan"),
    (r"gaufrette|wafer", "ويفر", "Gaufrette"),
    (r"madeleine", "مادلين", "Madeleine"),
    (r"biscotte|rusk", "بقسماط", "Biscottes"),
    (r"biscuit|cookie|galette|sable", "بسكويت", "Biscuits"),
    (r"\bglaces?\b|ice cream", "مثلجات", "Glace"),
    (r"\bcakes?\b|gateau|genoise", "كيك", "Cake"),
    (r"chocolat|chocolate", "شوكولاتة", "Chocolat"),
    (r"caramel|toffee", "كراميل", "Caramel"),
    (r"loukoum|lukum|turkish delight", "حلقوم", "Loukoum"),
    (r"halwa|halva", "حلوة الترك", "Halwa"),
    (r"chewing|\bgomme", "علكة", "Chewing-gum"),
    (r"bonbon|candy|candies|confiser", "حلوى", "Bonbons"),
    (r"\bchips\b|crisps", "شيبس", "Chips"),
    (r"cacahuete|peanut", "فول سوداني", "Cacahuètes"),
    (r"nectar|\bjus\b|juice", "عصير", "Jus"),
    (r"\bsodas?\b|gazeuse|\bcola\b", "مشروب غازي", "Boisson gazeuse"),
    (r"citronn?ade|limonade", "ليموناضة", "Limonade"),
    (r"boisson|drink|beverage", "مشروب", "Boisson"),
    (r"\beaux?\b|water", "ماء", "Eau"),
    (r"nescafe|\bcafes?\b|coffee", "قهوة", "Café"),
    (r"\bthes?\b|\btea\b", "شاي", "Thé"),
    (r"spaghetti", "سباغيتي", "Spaghetti"),
    (r"vermicelle", "شعرية", "Vermicelle"),
    (r"couscous", "كسكس", "Couscous"),
    (r"semoule|semolina", "سميد", "Semoule"),
    (r"\bfrik\b", "فريك", "Frik"),
    (r"noodle|nouille", "نودلز", "Nouilles"),
    (r"\bpates?\b|pasta|macaroni|penne", "عجائن", "Pâtes"),
    (r"farine|flour", "فرينة", "Farine"),
    (r"\briz\b|\brice\b", "أرز", "Riz"),
    (r"lentille", "عدس", "Lentilles"),
    (r"pois chiche|chickpea", "حمص", "Pois chiches"),
    (r"haricot|\bbeans?\b", "فاصوليا", "Haricots"),
    (r"\bsucre\b|sugar", "سكر", "Sucre"),
    (r"levure|yeast", "خميرة", "Levure"),
    (r"\bsel\b|\bsalt\b", "ملح", "Sel"),
    (r"mayonnaise", "مايونيز", "Mayonnaise"),
    (r"ketchup", "كاتشب", "Ketchup"),
    (r"moutarde|mustard", "خردل", "Moutarde"),
    (r"harissa", "هريسة", "Harissa"),
    (r"vinaigre|vinegar", "خل", "Vinaigre"),
    (r"huile|\boil\b", "زيت", "Huile"),
    (r"\bsauces?\b", "صلصة", "Sauce"),
    (r"poivre|pepper", "فلفل أسود", "Poivre"),
    (r"cumin", "كمون", "Cumin"),
    (r"bouillon|\bcubes?\b", "مرق", "Bouillon"),
    (r"epice|spice|ras el hanout", "توابل", "Épices"),
    (r"tomate|tomato", "طماطم", "Tomate"),
    (r"sardine", "سردين", "Sardines"),
    (r"\bthon\b|tuna", "تونة", "Thon"),
    (r"olive", "زيتون", "Olives"),
    (r"confiture|\bjams?\b", "مربى", "Confiture"),
    (r"\bmiel\b|honey", "عسل", "Miel"),
    (r"\bdattes?\b|deglet|\bdates\b", "تمر", "Dattes"),
    (r"cereale|cereal|corn ?flakes", "حبوب الفطور", "Céréales"),
    (r"avoine|\boats?\b", "شوفان", "Flocons d'avoine"),
    (r"cachir|kachir", "كاشير", "Cachir"),
    (r"pizza", "بيتزا", "Pizza"),
    (r"saucisse|merguez", "نقانق", "Saucisses"),
    (r"savon|soap", "صابون", "Savon"),
    (r"shampo", "شامبو", "Shampooing"),
    (r"deodorant", "مزيل العرق", "Déodorant"),
    (r"couches?\b|diaper", "حفاظات", "Couches"),
    (r"lessive|detergent|laundry", "مسحوق الغسيل", "Lessive"),
    (r"nettoyant", "منظف", "Nettoyant"),
]
NOUNS_C = [(re.compile(rx), ar, fr) for rx, ar, fr in NOUNS]
AR_TO_FR = [("معجون طماطم", "Concentré de tomate"), ("معجون أسنان", "Dentifrice"), ("زيت زيتون", "Huile d'olive"), ("مشروب غازي", "Boisson gazeuse"),
            ("جبن", "Fromage"), ("حليب", "Lait"), ("ياغورت", "Yaourt"), ("ياورت", "Yaourt"), ("رايب", "Raïb"), ("لبن", "Lben"), ("زبدة", "Beurre"), ("قشدة", "Crème"),
            ("بسكويت", "Biscuits"), ("كيك", "Cake"), ("شوكولا", "Chocolat"), ("حلقوم", "Loukoum"), ("حلوة الترك", "Halwa"), ("حلوى", "Bonbons"), ("علكة", "Chewing-gum"),
            ("شيبس", "Chips"), ("عصير", "Jus"), ("مشروب", "Boisson"), ("مياه", "Eau"), ("ماء", "Eau"), ("قهوة", "Café"), ("شاي", "Thé"), ("كسكس", "Couscous"), ("سميد", "Semoule"),
            ("فريك", "Frik"), ("شعرية", "Vermicelle"), ("عجائن", "Pâtes"), ("معكرونة", "Pâtes"), ("مقرونة", "Pâtes"), ("فرينة", "Farine"), ("دقيق", "Farine"), ("أرز", "Riz"),
            ("عدس", "Lentilles"), ("حمص", "Pois chiches"), ("فاصوليا", "Haricots"), ("سكر", "Sucre"), ("ملح", "Sel"), ("خميرة", "Levure"), ("مايونيز", "Mayonnaise"),
            ("هريسة", "Harissa"), ("خل", "Vinaigre"), ("زيت", "Huile"), ("صلصة", "Sauce"), ("توابل", "Épices"), ("طماطم", "Tomate"), ("سردين", "Sardines"), ("تونة", "Thon"),
            ("زيتون", "Olives"), ("مربى", "Confiture"), ("عسل", "Miel"), ("تمر", "Dattes"), ("كاشير", "Cachir"), ("مثلجات", "Glace"), ("صابون", "Savon"), ("شامبو", "Shampooing"),
            ("جافيل", "Eau de Javel"), ("حفاظات", "Couches"), ("منظف", "Nettoyant")]

UNITS_FR = {"g": "g", "gr": "g", "grs": "g", "gram": "g", "grams": "g", "grammes": "g", "gramme": "g", "kg": "kg", "kgs": "kg", "l": "L", "litre": "L", "litres": "L", "liter": "L", "lt": "L", "ltr": "L",
            "ml": "ml", "cl": "cl", "mg": "mg", "dl": "dl", "oz": "oz", "fl oz": "fl oz", "غ": "g", "غرام": "g", "جرام": "g", "كغ": "kg", "ل": "L", "لتر": "L", "مل": "ml"}
UNITS_AR = {"g": "غ", "kg": "كغ", "L": "ل", "ml": "مل", "cl": "سل", "mg": "مغ", "dl": "دسل", "oz": "أونصة", "fl oz": "أونصة"}
QTY = re.compile(r"(\d+(?:[.,]\d+)?)\s*(fl oz|grammes|gramme|grams|gram|litres|litre|liter|kgs|grs|ltr|kg|gr|ml|cl|mg|dl|lt|oz|g|l|غرام|جرام|لتر|كغ|غ|مل|ل)(?![a-z؀-ۿ])", re.I)
PACK = re.compile(r"(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(g|gr|ml|cl|l|kg)\b", re.I)


def strip_accents(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def norm(s):
    return re.sub(r"\s+", " ", strip_accents(s.lower())).strip()


def ean_ok(code):
    if not code.isdigit() or len(code) not in (8, 12, 13):
        return False
    digits = [int(c) for c in code]
    check = digits.pop()
    # Weights from the right: 3,1,3,1... starting with the digit just left of the check digit.
    total = sum(d * (3 if (len(digits) - i) % 2 == 1 else 1) for i, d in enumerate(digits))
    return (10 - total % 10) % 10 == check


def quantity(raw):
    """'120g' -> ('120 g', '120 غ'); pack sizes kept as '6 x 33 cl'."""
    if not raw:
        return None
    raw = raw.replace(" ", " ").strip().strip('"')
    m = PACK.search(raw)
    if m:
        u = UNITS_FR[m.group(3).lower()]
        n = m.group(2).replace(".", ",")
        return f"{m.group(1)} x {n} {u}", f"{m.group(1)} × {n} {UNITS_AR[u]}"
    m = QTY.search(raw)
    if not m:
        return None
    u = UNITS_FR.get(m.group(2).lower())
    if not u:
        return None
    n = m.group(1).replace(".", ",")
    if n in ("0", "0,0"):
        return None
    if u in ("g", "ml") and "," in n:
        return None
    return f"{n} {u}", f"{n} {UNITS_AR[u]}"


def has_qty(name):
    return bool(QTY.search(name) or PACK.search(name))


def split_scripts(name):
    """'Master Chipsماستر شيبس' -> ('Master Chips', 'ماستر شيبس')."""
    lat = re.sub(r"[؀-ۿ]+", " ", name)
    ara = re.sub(r"[A-Za-zÀ-ÿ]+", " ", name)
    clean = lambda s: re.sub(r"\s+", " ", re.sub(r"^[\s\-–|/,.()]+|[\s\-–|/,(]+$", "", s)).strip()
    return clean(lat), clean(ara)


def tidy(name):
    name = name.replace(" ", " ").replace("’", "'").replace("`", "'")
    name = re.sub(r"\s+", " ", name).strip(" -_.,;/|")
    name = re.sub(r"\(\s*\)", "", name).strip()
    if LATIN.search(name) and not AR.search(name):
        letters = [c for c in name if c.isalpha()]
        if letters and all(c.islower() for c in letters):
            name = name[0].upper() + name[1:]
        elif letters and all(c.isupper() for c in letters) and len(letters) > 4:
            name = name.lower()
            name = name[0].upper() + name[1:]
        elif name[0].islower():
            name = name[0].upper() + name[1:]
    return name


def first_brand(brands):
    for b in (brands or "").split(","):
        b = b.strip()
        if b and not b.startswith("xx:") and len(b) >= 2 and not re.search(r"\d{2,}\s*da\b", b.lower()):
            b = b.split("•")[0].strip()
            return b if b.lower() != b or not LATIN.search(b) else b[:1].upper() + b[1:]
    return ""


def classify(name_latin, text_ar, tags_latin, brand):
    """The product word that comes first in the name decides ('Chocolat au lait' is chocolate)."""
    found = []
    for order, (cat, rx, ars) in enumerate(RULES_C):
        m = rx.search(name_latin)
        if m:
            found.append((m.start(), order, cat))
        for a in ars:
            i = text_ar.find(a)
            if i >= 0:
                found.append((i, order, cat))
    if found:
        return min(found)[2]
    for cat, rx, _ars in RULES_C:
        if rx.search(tags_latin):
            return cat
    for cat, rx in BRANDS_C:
        if rx.search(name_latin) or rx.search(norm(brand)):
            return cat
    return "other"


def noun_ar(text):
    found = [(m.start(), i, ar, rx) for i, (rx, ar, _fr) in enumerate(NOUNS_C) for m in [rx.search(text)] if m]
    return (min(found)[2], min(found)[3]) if found else (None, None)


STOP = {"du", "de", "des", "la", "le", "les", "au", "aux", "et", "a", "en", "d", "l", "avec", "sans", "extra", "nature"}


def proper_words(fr, noun_rx):
    """Capitalised words after the first one: usually the brand or range ('Thon Marino' -> 'Marino')."""
    return " ".join(w for w in fr.split()[1:] if w[:1].isupper() and norm(w) not in STOP and not noun_rx.search(norm(w)))


def noun_fr(ar_text):
    found = [(ar_text.find(a), i, fr) for i, (a, fr) in enumerate(AR_TO_FR) if a in ar_text]
    return min(found)[2] if found else None


LIST_ITEM = re.compile(r"\{'lang': (\w+), 'text': (.*?)\}(?=, \{'lang'|\]$)")


def load_mobile(path):
    out = {}
    for line in open(path, encoding="utf-8", errors="replace"):
        p = line.rstrip("\n").split("\t")
        if len(p) < 4:
            continue
        names = {}
        for lang, text in LIST_ITEM.findall(p[1]):
            text = text.strip()
            if text and text != '""':
                names.setdefault(lang, text)
        out[p[0]] = {"names": names, "quantity": p[2].strip('"'), "brands": p[3].strip('"')}
    return out


def main(dz_path, mobile_path, out_path):
    mobile = load_mobile(mobile_path)
    rows = {}
    for line in open(dz_path, encoding="utf-8"):
        r = json.loads(line)
        rows[r["code"]] = r
    # Algerian barcodes only seen in the mobile dump.
    for code, m in mobile.items():
        if code.startswith("613") and code not in rows:
            rows[code] = {"code": code, "product_name": m["names"].get("main", ""), "generic_name": "", "quantity": m["quantity"],
                          "brands_en": m["brands"], "categories_tags": "", "main_category": "", "countries_tags": "en:algeria",
                          "unique_scans_n": "", "completeness": "0.3"}

    picked = {}
    for code, r in rows.items():
        if not ean_ok(code):
            continue
        local = code.startswith("613")
        sold = "en:algeria" in (r.get("countries_tags") or "")
        scans = int(r.get("unique_scans_n") or 0)
        completeness = float(r.get("completeness") or 0)
        if not local and not (sold and (scans >= 2 or completeness >= 0.6)):
            continue
        all_tags = (r.get("categories_tags") or "")
        tags = all_tags.split(",")[-1] + "," + (r.get("main_category") or "")
        if re.search(r"dietary-supplements|food-supplements|pet-food|alcoholic|wines|beers|medicines", all_tags):
            continue
        m = mobile.get(code, {"names": {}})
        names = m["names"]
        main_name = tidy(r.get("product_name") or names.get("main", ""))
        fr = ar = ""
        for cand in (names.get("fr", ""), main_name, names.get("en", "")):
            cand = tidy(cand)
            if cand and LATIN.search(cand):
                lat, ara = split_scripts(cand) if AR.search(cand) else (cand, "")
                fr = fr or lat
                ar = ar or ara
        for cand in (names.get("ar", ""), main_name):
            cand = tidy(cand)
            if cand and AR.search(cand):
                lat, ara = split_scripts(cand)
                ar = ar or (ara if LATIN.search(cand) else cand)
                fr = fr or lat
        if len(re.findall(r"[A-Za-zÀ-ÿ]", fr)) < 3:
            fr = ""
        if len(re.findall(r"[\u0600-\u06FF]", ar)) < 3:
            ar = ""
        fr = re.sub(r"\d{6,}", "", fr).strip()
        ar = re.sub(r"\d{6,}", "", ar).strip()
        if len(re.findall(r"[A-Za-zÀ-ÿ\u0600-\u06FF]", fr)) < 3 and len(re.findall(r"[\u0600-\u06FF]", ar)) < 3:
            continue
        if re.search(r"\d\s*mg\b|comprim|gelule|medicament|\bgin\b|vodka|whisk|\bvins?\b|\bwine|\bbiere|\bbeer|\brhum\b|liqueur|alcool|champagne|\bpastis", norm(fr + " " + (r.get("quantity") or ""))):
            continue
        fr = re.sub(r"\s*\d+\s*da\b", "", fr, flags=re.I).strip()
        if re.search(r"\b(test|unknown|inconnu|produit)\b", norm(fr)) and len(fr) < 12:
            continue
        brand = first_brand(r.get("brands_en") or m.get("brands", ""))
        qty = quantity(r.get("quantity") or m.get("quantity", ""))
        name_latin = norm(fr + " " + (r.get("generic_name") or ""))
        tags_latin = norm(tags.replace("-", " ").replace("en:", " ").replace("fr:", " "))
        cat = classify(name_latin, ar, tags_latin, brand)
        # Fill the missing language from what the product is.
        if not ar:
            noun, noun_rx = noun_ar(name_latin)
            if noun:
                ar = (noun + " " + (brand or proper_words(fr, noun_rx))).strip()
        if not fr:
            noun = noun_fr(ar)
            fr = (noun + (f" {brand}" if brand else "")) if noun else ar
        if brand and fr and norm(brand) not in norm(fr) and len(fr) < 40:
            fr = f"{fr} {brand}"
        if brand and ar and not AR.search(brand) and norm(brand) not in norm(ar) and ar != fr and len(ar) < 40:
            ar = f"{ar} {brand}"
        if qty and not has_qty(fr):
            fr = f"{fr} {qty[0]}"
        if qty and ar and not has_qty(ar):
            ar = f"{ar} {qty[1]}"
        fr, ar = fr[:80].strip(), (ar or fr)[:80].strip()
        if cat == "other" and not (qty and brand) and scans < 2 and completeness < 0.5:
            continue
        score = scans * 2 + completeness * 5 + (3 if local else 0) + (1 if qty else 0) + (1 if AR.search(ar) else 0)
        picked[code] = (score, code, fr, ar, CAT_INDEX[cat])

    # Same name, brand and size twice: keep the better documented barcode.
    best = {}
    for score, code, fr, ar, cat in picked.values():
        key = norm(fr)
        if key not in best or best[key][0] < score:
            best[key] = (score, code, fr, ar, cat)
    items = sorted(best.values(), key=lambda x: (x[4], norm(x[2])))
    out = {
        "source": "Open Food Facts (ODbL), https://world.openfoodfacts.org",
        "categories": [{"key": k, "fr": fr, "ar": ar, "color": color} for k, fr, ar, color in CATEGORIES],
        "items": [[code, fr, ar, cat] for _s, code, fr, ar, cat in items],
    }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    counts = {}
    for it in items:
        counts[CATEGORIES[it[4]][0]] = counts.get(CATEGORIES[it[4]][0], 0) + 1
    print(len(items), "products", counts, file=sys.stderr)


if __name__ == "__main__":
    main(*sys.argv[1:4])
