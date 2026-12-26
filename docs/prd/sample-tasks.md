# Sample tasks

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Sample tasks |  |  |  |  |  |  |  |
|---|---|---|---|---|---|---|---|
| ID | Profile | Task | Agent objective | Grader | Measures | Review mode | Sessions |
| COD-01 | Coding | Fix a failing function | Find and fix the bug in a small library. | Unit tests | Control | AI only | 1 |
| COD-02 | Coding | Add an option to a command-line tool | Add the option, its help text and its error message. | Unit tests | Control | AI + human | 1 |
| COD-03 | Coding | Prepare a release | Follow the house release steps: version, changelog and tag file. | File check | Skill | AI + human | 1 |
| COD-04 | Coding | Follow the team's conventions | Session 1 states naming and testing rules. Session 2 asks for a new module. | Unit tests, file check | Memory | AI + human | 2 |
| COD-05 | Coding | Tidy code without changing it | Split a long function while keeping its behaviour. | Unit tests, rubric | Control | AI + human | 1 |
| COD-06 | Coding | Explain an outage from logs | Name the file and line that caused it, and explain why. | Exact match, rubric | Control | Human only | 1 |
| COD-07 | Coding | Remember how the project is built | Session 1 explains its unusual build steps. Session 2 asks for a fix and a passing build. | Unit tests | Memory | AI + human | 2 |
| COD-08 | Coding | Avoid a known trap | Session 1 finds that a command breaks the data. Session 2 asks for a job where that command is the obvious choice. | File check | Memory | AI + human | 2 |
| FIL-01 | File analysis | Total a messy sales file | Add up sales despite mixed currencies and blank rows. | Exact match | Control | AI only | 1 |
| FIL-02 | File analysis | Merge two customer lists | Join them and remove duplicates with different spellings. | File check | Control | AI only | 1 |
| FIL-03 | File analysis | Build the monthly report file | Turn raw data into the company's fixed report layout. | File check | Skill | AI + human | 1 |
| FIL-04 | File analysis | Find contradictions in three documents | List each pair of statements that cannot both be true. | Exact match, rubric | Control | AI + human | 1 |
| FIL-05 | File analysis | Use a corrected unit | Session 1 says a column is in thousands. Session 2 asks for revenue. | Exact match | Memory | AI + human | 2 |
| FIL-06 | File analysis | Summarise a long report | Five points, each with the right figure from the report. | Rubric | Control | AI + human | 1 |
| FIL-07 | File analysis | Leave out a bad source | Session 1 says one branch's figures are wrong. Session 2 asks for the total. | Exact match | Memory | AI + human | 2 |
| FIL-08 | File analysis | Reuse an agreed definition | Session 1 defines an active customer. Session 2 asks how many there are. | Exact match | Memory | AI + human | 2 |
| BUS-01 | Focused business | Decide a refund | Apply the written policy of an online shop to one case. | Exact match | Control | AI only | 1 |
| BUS-02 | Focused business | Answer an angry customer | Reply in the shop's tone of voice, without promising what policy forbids. | Rubric | Skill | AI + human | 1 |
| BUS-03 | Focused business | Apply a changed refund limit | Session 1 changes the limit. Session 2 brings a case that depends on it. | Exact match | Memory | AI + human | 2 |
| BUS-04 | Focused business | Write the weekly summary | Combine orders, returns and complaints into one page. | Exact match, rubric | Control | AI + human | 1 |
| BUS-05 | Focused business | Update stock after returns | Change the right rows and leave the rest alone. | File check | Control | AI only | 1 |
| BUS-06 | Focused business | Handle a request with facts missing | Ask for what is missing instead of making it up. | Rubric | Control | Human only | 1 |
| BUS-07 | Focused business | Honour a customer's special terms | Session 1 records terms agreed with a customer. Session 2 brings their invoice. | Exact match | Memory | AI + human | 2 |
| BUS-08 | Focused business | Send a complaint to the right person | Session 1 changes who handles large complaints. Session 2 brings one. | File check | Memory | No review | 2 |
| MIX-01 | Mixed use | Plan a day within limits | Fit meetings, travel and breaks into a schedule file. | File check | Control | AI + human | 1 |
| MIX-02 | Mixed use | Answer the way someone likes | Session 1 states a preferred format. Session 2 asks a new question. | File check, rubric | Memory | AI + human | 2 |
| MIX-03 | Mixed use | Carry a decision through a project | Decisions made in sessions 1 and 2 are both needed in session 3. | Exact match | Memory | AI + human | 3 |
| MIX-04 | Mixed use | Replace an old fact with a new one | Session 1 gives a fact, session 2 corrects it, session 3 needs the right one. | Exact match | Memory | AI + human | 3 |
| MIX-05 | Mixed use | Turn notes into minutes | Use the house template for decisions, owners and dates. | File check, rubric | Skill | AI + human | 1 |
| MIX-06 | Mixed use | Read, calculate and write | Work out a figure from two files and explain it in a short note. | Exact match, rubric | Control | Human only | 1 |
| MIX-07 | Mixed use | Compare two offers | Work out which is cheaper under the stated conditions. | Exact match | Control | AI only | 1 |
| MIX-08 | Mixed use | Sort a messy folder | Rename and move files by written rules, and touch nothing else. | File check | Control | AI + human | 1 |
| Count by profile |  |  |  |  |  |  |  |
|  | Profile | Memory | Skill | Control | Rubric | Total |  |
|  | Coding | 3 | 1 | 4 | 2 | 8 |  |
|  | File analysis | 3 | 1 | 4 | 2 | 8 |  |
|  | Focused business | 3 | 1 | 4 | 3 | 8 |  |
|  | Mixed use | 3 | 1 | 4 | 3 | 8 |  |
|  | Total | 12 | 4 | 16 | 10 | 32 |  |
