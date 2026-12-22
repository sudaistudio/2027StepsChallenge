"""Writes sample-100-employees.xlsx: 100 made-up people for a trial, also usable as a template for the real list."""
import random, pathlib, openpyxl
random.seed(2027)
F = "Aarav Aditi Amit Ananya Arjun Asha Bhavna Chetan Deepa Dev Farah Gaurav Harsh Isha Jatin Kavita Kiran Lata Manish Meera Mohan Neha Nikhil Pooja Prakash Priya Rahul Rekha Rohan Sana Sanjay Seema Sunil Swati Tanvi Uday Varun Vidya Vikram Zoya".split()
L = "Agarwal Bhatt Chavan Desai Fernandes Gupta Iyer Jadhav Joshi Kale Khan Kulkarni Mehta Mishra Nair Patel Patil Pillai Rao Sawant Shah Sharma Shetty Singh Verma".split()
DEPT = {"Sales": 26, "Operations": 20, "Finance": 12, "HR": 10, "Training": 10, "Actuary": 8, "IT": 8, "Legal and Compliance": 6}
TOP = ["Executive Vice President"] * 2 + ["Senior Vice President"] * 8 + ["Vice President"] * 14
REST = ["Deputy Vice President"] * 10 + ["Assistant Vice President"] * 14 + ["Chief Manager"] * 12 + ["Senior Manager"] * 14 + ["Manager"] * 14 + ["Assistant Manager"] * 12
names = random.sample([f"{a} {b}" for a in F for b in L], 100)
titles = TOP + REST; random.shuffle(titles)
depts = [d for d, n in DEPT.items() for _ in range(n)]
wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Employees"
# The same headings as the real list. Mobile numbers and email addresses here are made up.
ws.append(["Employee Id", "Full Name", "Age as of 31-Dec", "Gender", "Job Level", "Category", "Business Unit", "Current Function", "Office Location Code", "Official Email Id", "Primary Mobile"])
FUNC = {"Sales": ["Bancassurance", "Agency"], "Operations": ["Field Operations", "Customer Onboarding"], "IT": ["Business Applications", "Infrastructure"]}
LOC = ["Corporate Office - B1", "Corporate Office - B3", "Pune BO", "Lucknow BO", "Nagpur BO"]
WOMEN = set("Aditi Ananya Asha Bhavna Deepa Farah Isha Kavita Kiran Lata Meera Neha Pooja Priya Rekha Sana Seema Swati Tanvi Vidya Zoya".split())  # made-up people
def age(t): return random.randint(38, 57) if t in TOP else random.randint(30, 50) if "Vice" in t or "Chief" in t else random.randint(22, 42)
for i in range(100): ws.append([f"S{i + 1:03}", names[i], age(titles[i]), "Female" if names[i].split()[0] in WOMEN else "Male", titles[i], "VP & Above" if titles[i] in TOP else "AVP & Below", depts[i],
                                FUNC.get(depts[i], [depts[i]])[i % len(FUNC.get(depts[i], [1]))], LOC[i % 5 if titles[i] not in TOP else i % 2], f"s{i + 1:03}@example.com", 9000000001 + i])
for c, w in zip("ABCDEFGHIJK", (14, 24, 18, 10, 28, 14, 24, 24, 24, 22, 16)): ws.column_dimensions[c].width = w
for c in ws[1]: c.font = openpyxl.styles.Font(bold=True)
wb.save(pathlib.Path(__file__).parent.parent / "sample-100-employees.xlsx")

# Made-up steps for all 39 days in the same layout as the organiser's step sheet
import datetime
sb = openpyxl.Workbook(); ss = sb.active; ss.title = "Steps"
ss.append(["Employee ID", "Name"] + [datetime.date(2027, 1, 1) + datetime.timedelta(d) for d in range(39)])
later = random.Random(77)
for i in range(100):
    base = random.triangular(3500, 14500, 7800)
    first = [max(400, int(random.gauss(base, 1500))) for _ in range(6)]
    form = [1] + [later.uniform(.7, 1.35) for _ in range(3)]  # people do better in some streams than others
    ss.append([f"S{i + 1:03}", names[i]] + first + [max(400, int(later.gauss(base * form[(d > 9) + (d > 19) + (d > 30)], 1500))) for d in range(6, 39)])
sb.save(pathlib.Path(__file__).parent / "sample-steps.xlsx")
