#!/usr/bin/env python3
"""ML-03 reproducible QLoRA training entrypoint for Colab/Kaggle GPU.
Dry-run validates ML-02 splits and writes a training record without claiming training.
Real run requires GPU deps (torch, transformers, peft, trl, bitsandbytes) and HF access.
"""
import argparse, hashlib, json, pathlib, sys
MODEL="meta-llama/Llama-3.2-3B-Instruct"; REVISION="pinned-in-notebook-before-run"
def sha(p): return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
def main():
 a=argparse.ArgumentParser();a.add_argument('--train',default='data/ml02/train.jsonl');a.add_argument('--dev',default='data/ml02/dev.jsonl');a.add_argument('--output',default='ml/ml03/training-record.json');a.add_argument('--dry-run',action='store_true');a.add_argument('--epochs',type=float,default=1);a.add_argument('--seed',type=int,default=20261228);args=a.parse_args()
 for p in [args.train,args.dev]:
  if not pathlib.Path(p).exists(): print(f'missing split: {p}',file=sys.stderr);return 2
 record={"model":MODEL,"revision":REVISION,"method":"QLoRA 4-bit NF4, LoRA r=16 alpha=32 dropout=0.05","train_split":args.train,"train_sha256":sha(args.train),"dev_sha256":sha(args.dev),"seed":args.seed,"epochs":args.epochs,"status":"dry-run-only-not-trained" if args.dry_run else "training-requested","serving":"provider pool; register adapter as versioned provider, rollback by disabling adapter version","limits":"Synthetic/pilot split until full ML-01 dataset rerun; no production quality claim."}
 pathlib.Path(args.output).parent.mkdir(parents=True,exist_ok=True);pathlib.Path(args.output).write_text(json.dumps(record,indent=2))
 if args.dry_run: print(json.dumps(record,indent=2));return 0
 try:
  import torch  # noqa
 except Exception as e:
  print(f'GPU training deps unavailable: {e}',file=sys.stderr);return 3
 print('No training performed by this script; use ml/ml03/qlora_colab_kaggle.ipynb for the pinned GPU run.',file=sys.stderr)
 return 3
if __name__=='__main__': raise SystemExit(main())
