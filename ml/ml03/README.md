# ML-03 reproducible QLoRA training/serving
Route approved by Huzaifa: free Colab/Kaggle GPU training, serving through provider pool.
- Base model pinned: `meta-llama/Llama-3.2-3B-Instruct` (record exact HF revision in notebook run).
- Train only on ML-02 train split; dev for evaluation; frozen test untouched.
- `python3 ml/ml03/train_qlora.py --dry-run` validates splits/hashes and writes `training-record.json`. Dry-run is not training evidence.
- Notebook: `qlora_colab_kaggle.ipynb` for GPU run; save adapter, logs, metrics, seed, hashes.
- Serving: register adapter as a versioned provider-pool provider; rollback by disabling that adapter version and falling back to previous provider.
- Limit: synthetic/pilot data until full reviewed ML-01 dataset arrives and ML-02/ML-03 are rerun.
