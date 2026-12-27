import argparse

parser = argparse.ArgumentParser()
parser.add_argument("label")
parser.add_argument("--copies", type=int, default=1, help="number of copies to print")
args = parser.parse_args()
if args.copies <= 0:
    parser.error("copies must be positive")
for _ in range(args.copies):
    print(args.label)
