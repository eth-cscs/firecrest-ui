# FirecREST UI Documentation

## Dashboard

The dashboard provides an overview of accessible clusters and their health status. Each cluster card shows the system's health, workload scheduler and filesystem service checks, and a link to navigate to the system.

![Dashboard Overview](../screenshots/01_dashboard-health-checks.png)

## Job Scheduler

### Job Scheduler View

The Job Scheduler lists all jobs for the selected account, showing their status, name, submitting user, and partition. New jobs can be submitted using the **Submit new Job** button at the top-right.

![Job Scheduler View](../screenshots/02_job-scheduler-completed.png)

### Submit a Job

Clicking **Submit new Job** opens a form to submit a new SLURM batch job. It requires selecting a system, account, and optionally a job name and working directory. A local SLURM script file must be provided. Advanced options are available via a collapsible section.

![Submit a Job Form](../screenshots/02_job-scheduler-create.png)

### Job Details

Clicking a job opens its detail page with a split layout: the left panel displays the job's standard output, and the right panel shows metadata including Job ID, status, submitting user, execution times, and download links for StdOut, StdErr, and StdIn files.

![Job Details Page](../screenshots/02_job-details.png)

## File Manager

The File Manager lists files for a specific cluster and account. Users can navigate the directory tree and perform basic file operations (e.g., copy, move, rename, delete, create directory).

Files can be uploaded via drag-and-drop or file selection, and downloaded individually. File uploads are handled transparently based on file size:
- Files smaller than 5MB are uploaded directly.
- Larger files require a file transfer job (typically via S3 storage).

Known file types (text, images, PDF, HDF5) under 5MB can also be previewed directly in the browser without downloading.

![File Manager View](../screenshots/03_file-manager.png)

### File Preview

Clicking the preview icon on a supported file opens a slide-in panel with an inline preview. Text files, images, and PDFs under 5MB can be previewed directly in the browser without downloading.

![File Preview Panel](../screenshots/03_file-manager-preview.png)

#### HDF5 Files

HDF5 files (`.h5`, `.hdf5`, `.he5`) under 5MB open in a structure viewer instead of a raw preview. It shows the file's hierarchy as a tree of groups, datasets and links. Selecting a node shows its details:

- **Datasets**: data type, shape, max shape, storage layout (contiguous or chunked) and compression filters.
- **Groups**: number of members.
- **Soft and external links**: their target path. Broken soft links are flagged.
- **Attributes**: their values. Large attribute arrays and long strings are not shown in full.

The viewer shows metadata only, not dataset values. Very large files are only partly shown: the tree stops at 5,000 nodes and 64 levels deep, and a notice says which limit was reached. For a group that was cut short, the member count shows both how many members it has and how many are listed.

!!! note "Third-party dependency"
    HDF5 parsing happens entirely in the browser with [h5wasm](https://github.com/usnistgov/h5wasm), the HDF5 C library compiled to WebAssembly. The library adds about 1MB (gzipped) to the client bundle. This code is downloaded only the first time a user previews an HDF5 file, and the browser then caches it. Other pages and preview types do not load it. h5wasm is distributed under the NIST software notice and the HDF5 licence, which both allow redistribution.
