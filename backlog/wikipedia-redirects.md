# Wikipedia redirects to make or fix

Names that audits quote as another name for their subject (`aliases`, SUPPORTED or SPELLING) but
that Wikipedia doesn't redirect to the subject's article, so the tools don't count them as names. Found
2026-12-04 from the published profiles: 247 such names, mostly one-off phrasings or foreign-language terms.
Only common forms are listed. Names that differ only by a hyphen are left out, because the quote check
already matches them.

After editing Wikipedia, refresh the cached redirect lists of the target articles, then run a full build
(`audits/lines.json` depends on the file):

    node scripts/resolve-articles.js --refresh "Defensive democracy" "Christian fascism" "Shia Islamism" ...
    node scripts/build.js && node test.js

Each redirect uses this form:

    #REDIRECT [[Shia Islamism]]

    {{Redirect category shell|
    {{R from alternative spelling}}
    }}

## Bad redirects (retarget to the whole article)

| Page | Now | Change to | Why |
|---|---|---|---|
| Militant democracy | Defensive democracy#Germany | `[[Defensive democracy]]`, `{{R from alternative name}}` | The article's first sentence says "also frequently referred to as militant democracy". The name isn't only German (Loewenstein, Sajó, Rijpkema). |
| Christofascism | Christian fascism#American history and politics | `[[Christian fascism]]`, `{{R from alternative spelling}}` | The best-known use is Dorothee Sölle's, in another section. "Christo-fascism" already points to the whole article. |
| Defense Planning Guidance | Wolfowitz Doctrine#DPG, Wolfowitz Doctrine, and NSS | `[[Wolfowitz Doctrine]]`, `{{R from alternative name}}` | The article's subject is the 1992 draft of this document, and its sources use this name. Its 2026-12-30 audit has no answers because none of its sources say "Wolfowitz Doctrine"; re-audit it once the name counts. |

## Missing redirects

| New page | Target | Category |
|---|---|---|
| Jihadi Salafism | Salafi jihadism | R from alternative name |
| Shiite Islamism | Shia Islamism | R from alternative spelling |
| Shi'a Islamism | Shia Islamism | R from alternative spelling |
| Saharawi nationalism | Sahrawi nationalism | R from alternative spelling |
| Egoistic anarchism | Egoist anarchism | R from alternative spelling |
| Feminist anarchism | Anarcha-feminism | R from alternative name |
| Nonviolent anarchism | Anarcho-pacifism | R from alternative name |
| Military-first politics | Songun | R from alternative name |
| Songun politics | Songun | R from alternative name |
| Alternative globalization | Alter-globalization | R from alternative name |
| Social doctrine of the Church | Catholic social teaching | R from alternative name |
| Nordic model of social democracy | Nordic model | R from long name |
| Welfare state chauvinism | Welfare chauvinism | R from alternative name |
| Romanian national communism | National communism in Romania | R from alternative name |
| Prachandapath | Marxism–Leninism–Maoism–Prachanda Path | R from alternative spelling |
| Islamo-nationalism | Islamic nationalism | R from alternative name |
| Pluralistic democracy | Pluralist democracy | R from alternative spelling |

## Left as they are

- Odinism (tagged a subtopic of Heathenry) and Total state (tagged related to Totalitarianism): the tags look right.
- "Two Nations Theory": the article "Two Nations theory" already exists, so the name is ambiguous.
- "Seamless garment": points to the Seamless robe of Jesus, while it is also a name for the consistent life
  ethic. That calls for a hatnote, not a redirect.
