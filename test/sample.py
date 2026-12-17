"""Writes sample-employees.xlsx: 400 made-up people for a trial run."""
import random, pathlib, openpyxl
random.seed(7)
F = "Aarav Aditi Amit Ananya Arjun Asha Bhavna Chetan Deepa Dev Farah Gaurav Harsh Isha Jatin Kavita Kiran Lata Manish Meera Mohan Neha Nikhil Pooja Prakash Priya Rahul Rekha Rohan Sana Sanjay Seema Sunil Swati Tanvi Uday Varun Vidya Vikram Zoya".split()
L = "Agarwal Bhatt Chavan Desai Fernandes Gupta Iyer Jadhav Joshi Kale Khan Kulkarni Mehta Mishra Nair Patel Patil Pillai Rao Sawant Shah Sharma Shetty Singh Verma".split()
D = {"Sales": 130, "Operations": 90, "Finance": 45, "HR": 25, "Training": 30, "Actuary": 20, "IT": 35, "Legal and Compliance": 25}
G = [("Executive Vice President", 1), ("Senior Vice President", 2), ("Vice President", 5), ("Deputy Vice President", 6), ("Assistant Vice President", 9), ("Chief Manager", 14), ("Senior Manager", 18), ("Manager", 22), ("Assistant Manager", 23)]
names = random.sample([f"{a} {b}" for a in F for b in L], 400)
wb = openpyxl.Workbook(); ws = wb.active
ws.append(["Employee ID", "Employee Name", "Department", "Designation"])
i = 0
for d, n in D.items():
    for _ in range(n):
        ws.append([f"E{1001+i}", names[i], d, random.choices([g for g, _ in G], [w for _, w in G])[0]]); i += 1
wb.save(pathlib.Path(__file__).parent / "sample-employees.xlsx")
